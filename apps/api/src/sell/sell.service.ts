import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { randomInt } from 'node:crypto';
import { DB, type Database } from '../db/db.module.js';
import { events, promos, trackLinks, waitlist } from '../db/schema.js';
import { isDuplicate } from '../orders/orders.service.js';
import { categoriesOf, promosOn } from './promos.js';
import type { CurrentUser } from '../auth/auth.service.js';
import type { PromoDto } from './sell.dto.js';

const SMALL = 'abcdefghjkmnpqrstuvwxyz23456789';
const MAX_LINKS = 50;
const MAX_PROMOS = 50;

/** L'organisation à laquelle se limite une demande ; `null` : toutes. */
export type Scope = string | null;
export function scopeOf(user: CurrentUser): Scope {
  if (user.role === 'super_admin') return null;
  if (!user.organizationId) throw new ForbiddenException();
  return user.organizationId;
}

/** Codes promo et liens de suivi, réglés par l'organisateur de l'événement. */
@Injectable()
export class SellService {
  private readonly site: string;
  constructor(
    @Inject(DB) private readonly db: Database,
    config: ConfigService,
  ) {
    this.site = config.getOrThrow<string>('WEB_ORIGIN');
  }

  /** `organizationId` vide : le super admin, qui agit sur tous les événements. */
  async mine(organizationId: Scope, id: string) {
    const [event] = await this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.id, id),
          organizationId === null
            ? undefined
            : eq(events.organizationId, organizationId),
        ),
      );
    if (!event) throw new NotFoundException('Événement introuvable.');
    return event;
  }

  /** Tout ce que montre l'onglet « Promotion ». */
  async overview(organizationId: Scope, id: string) {
    const event = await this.mine(organizationId, id);
    const paid = sql`o.status = 'paid'`;
    const [codes, links, waiting] = await Promise.all([
      this.db
        .select({
          id: promos.id,
          code: promos.code,
          percent: promos.percent,
          amountXof: promos.amountXof,
          oneFree: promos.oneFree,
          categories: promos.categories,
          maxSeats: promos.maxSeats,
          endsAt: promos.endsAt,
          active: promos.active,
          seats: sql<number>`(select count(*)::int from orders o join order_seats s on s.order_id = o.id
            where o.promo_id = promos.id and ${paid} and s.discount_xof > 0)`,
          discountXof: sql<number>`(select coalesce(sum(s.discount_xof), 0)::float8 from orders o join order_seats s on s.order_id = o.id
            where o.promo_id = promos.id and ${paid})`,
          ticketsXof: sql<number>`(select coalesce(sum(o.total_xof - o.fee_xof - o.insurance_xof), 0)::float8 from orders o
            where o.promo_id = promos.id and ${paid})`,
        })
        .from(promos)
        .where(eq(promos.eventId, id))
        .orderBy(desc(promos.createdAt)),
      this.db
        .select({
          id: trackLinks.id,
          name: trackLinks.name,
          code: trackLinks.code,
          clicks: trackLinks.clicks,
          orders: sql<number>`(select count(*)::int from orders o where o.source_id = track_links.id and ${paid})`,
          seats: sql<number>`(select count(*)::int from orders o join order_seats s on s.order_id = o.id
            where o.source_id = track_links.id and ${paid})`,
          ticketsXof: sql<number>`(select coalesce(sum(o.total_xof - o.fee_xof - o.insurance_xof), 0)::float8 from orders o
            where o.source_id = track_links.id and ${paid})`,
        })
        .from(trackLinks)
        .where(and(eq(trackLinks.eventId, id), isNull(trackLinks.archivedAt)))
        .orderBy(desc(trackLinks.createdAt)),
      this.db
        .select({
          total: sql<number>`count(*)::int`,
          told: sql<number>`count(${waitlist.toldAt})::int`,
        })
        .from(waitlist)
        .where(eq(waitlist.eventId, id)),
    ]);
    const url = `${this.site}/evenement/${event.slug}`;
    return {
      url,
      /** Le super admin permet-il les réductions ici ? */
      allowed: await promosOn(this.db, event),
      promos: codes,
      links: links.map((l) => ({ ...l, url: `${url}?de=${l.code}` })),
      waiting: waiting[0],
    };
  }

  // ---------- Codes promo ----------
  async createPromo(organizationId: string, id: string, dto: PromoDto) {
    const event = await this.mine(organizationId, id);
    if (!(await promosOn(this.db, event)))
      throw new ForbiddenException(
        '8Tickets ne permet pas de réduction sur cet événement.',
      );
    if ([dto.percent, dto.amountXof, dto.oneFree].filter(Boolean).length !== 1)
      throw new BadRequestException(
        'Choisissez une seule remise : en pourcentage, en francs, ou une place offerte.',
      );
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    if (endsAt && endsAt <= new Date())
      throw new BadRequestException('Choisissez une date de fin à venir.');
    const known = await categoriesOf(this.db, id);
    if (dto.categories?.some((c) => !known.includes(c)))
      throw new BadRequestException('Cette catégorie n’existe plus.');
    if ((await this.db.$count(promos, eq(promos.eventId, id))) >= MAX_PROMOS)
      throw new BadRequestException(
        `${MAX_PROMOS} codes au plus par événement.`,
      );
    try {
      await this.db.insert(promos).values({
        eventId: id,
        code: dto.code,
        percent: dto.percent,
        amountXof: dto.amountXof,
        oneFree: !!dto.oneFree,
        categories: dto.categories,
        maxSeats: dto.maxSeats,
        endsAt,
      });
    } catch (e) {
      if (isDuplicate(e))
        throw new ConflictException('Ce code existe déjà pour cet événement.');
      throw e;
    }
    return this.overview(organizationId, id);
  }

  /** Un code ne s'efface pas : ses ventes restent comptées. */
  async setPromo(
    organizationId: Scope,
    id: string,
    promo: string,
    active: boolean,
  ) {
    await this.mine(organizationId, id);
    const done = await this.db
      .update(promos)
      .set({ active })
      .where(and(eq(promos.id, promo), eq(promos.eventId, id)))
      .returning({ id: promos.id });
    if (!done.length) throw new NotFoundException('Code introuvable.');
    return this.overview(organizationId, id);
  }

  // ---------- Liens de suivi ----------
  async createLink(organizationId: Scope, id: string, name: string) {
    await this.mine(organizationId, id);
    const n = await this.db.$count(
      trackLinks,
      and(eq(trackLinks.eventId, id), isNull(trackLinks.archivedAt)),
    );
    if (n >= MAX_LINKS)
      throw new BadRequestException(`${MAX_LINKS} liens au plus.`);
    await this.db.insert(trackLinks).values({
      eventId: id,
      name,
      code: Array.from(
        { length: 8 },
        () => SMALL[randomInt(SMALL.length)],
      ).join(''),
    });
    return this.overview(organizationId, id);
  }

  /** Retiré de la liste. L'adresse déjà partagée ouvre toujours l'événement. */
  async archiveLink(organizationId: Scope, id: string, link: string) {
    await this.mine(organizationId, id);
    await this.db
      .update(trackLinks)
      .set({ archivedAt: new Date() })
      .where(and(eq(trackLinks.id, link), eq(trackLinks.eventId, id)));
    return this.overview(organizationId, id);
  }

  async click(code: string) {
    await this.db
      .update(trackLinks)
      .set({ clicks: sql`${trackLinks.clicks} + 1` })
      .where(and(eq(trackLinks.code, code), isNull(trackLinks.archivedAt)));
    return { ok: true };
  }
}
