import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  ne,
  or,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { randomBytes } from 'node:crypto';
import { DB, type Database, type Tx } from '../db/db.module.js';
import {
  checkins,
  events,
  orders,
  orderSeats,
  organizations,
  payments,
  placeCommune,
  placeName,
  pushDevices,
  ticketTypes,
  venues,
} from '../db/schema.js';
import { cancelResales } from '../resale/resales.js';
import {
  capacities,
  checkPapier,
  checkPortesEvenement,
  checkZones,
  onSale,
  type Papier,
  placeLabel,
  MAX_LIBRES,
  planLibre,
  planOf,
  type Plan,
  type Zones,
} from '../halls/plan.js';
import { CoversService } from './covers.service.js';
import type { EventDto, MoveDto, SalesDto } from './events.dto.js';
import { saleOf } from './sale.js';
import { announceAt } from '../messages/announce.rules.js';
import { closeAll, moveAll } from '../instalments/plans.js';
import { daysUntil, deadlineOf, defaultRules } from '../instalments/rules.js';
import { defaultPromos } from '../sell/promos.js';
import { defaultFree, freeUsed } from '../sell/quota.js';
import { ratesOf, toBp, toPercent } from '../orders/commission.js';
import { protectionOf } from '../passes/protection.js';

type Status = (typeof events.$inferSelect)['status'];
const slugify = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'evenement';

/** « Bientôt complet » sous cette part de places restantes. */
const FEW = 0.15;
const isFree = sql`coalesce(${events.plan} ->> 'placement' = 'libre', false)`;

@Injectable()
export class EventsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly covers: CoversService,
  ) {}

  // ---------- Site public ----------
  async listPublic() {
    const rows = await this.find(
      and(eq(events.status, 'published'), gt(events.startsAt, new Date())),
      asc(events.startsAt),
    );
    return this.withStock(rows);
  }

  async getPublic(slug: string) {
    const [row] = await this.find(
      and(
        eq(events.slug, slug),
        // Annulé, sa page reste : elle le dit à ceux qui ont gardé le lien.
        inArray(events.status, ['published', 'cancelled']),
      ),
    );
    if (!row) throw new NotFoundException('Événement introuvable.');
    return (await this.withStock([row]))[0];
  }

  // ---------- Organisateur ----------
  async listMine(organizationId: string) {
    return this.withSales(
      await this.find(
        eq(events.organizationId, organizationId),
        desc(events.createdAt),
      ),
    );
  }

  async detail(organizationId: string, id: string) {
    const [event] = await this.withSales([
      await this.getMine(organizationId, id),
    ]);
    return event;
  }

  async getMine(organizationId: string, id: string) {
    const [row] = await this.find(
      and(eq(events.id, id), eq(events.organizationId, organizationId)),
    );
    if (!row) throw new NotFoundException('Événement introuvable.');
    return row;
  }

  async create(organizationId: string, dto: EventDto) {
    const dates = parseDates(dto);
    const id = await this.db.transaction(async (tx) => {
      const hall = await this.hall(tx, dto);
      const [event] = await tx
        .insert(events)
        .values({
          ...dates,
          organizationId,
          ...hall.where,
          plan: hall.plan,
          zones: hall.zones,
          paper: hall.paper,
          portes: hall.portes,
          // Suffixe aléatoire : deux événements peuvent porter le même nom.
          slug: `${slugify(dto.title)}-${randomBytes(3).toString('hex')}`,
          title: dto.title,
          category: dto.category,
          description: dto.description,
        })
        .returning({ id: events.id });
      await tx.insert(ticketTypes).values(hall.types(event.id));
      return event.id;
    });
    return this.getMine(organizationId, id);
  }

  async update(organizationId: string, id: string, dto: EventDto) {
    const dates = parseDates(dto);
    await this.db.transaction(async (tx) => {
      await this.lockEditable(tx, organizationId, id);
      const hall = await this.hall(tx, dto);
      await tx
        .update(events)
        .set({
          ...dates,
          ...hall.where,
          plan: hall.plan,
          zones: hall.zones,
          paper: hall.paper,
          portes: hall.portes,
          title: dto.title,
          category: dto.category,
          description: dto.description,
        })
        .where(eq(events.id, id));
      const before = await tx
        .delete(ticketTypes)
        .where(eq(ticketTypes.eventId, id))
        .returning();
      await tx.insert(ticketTypes).values(
        hall.types(id).map((t) => ({
          ...t,
          // Une catégorie gardée sous le même nom garde son paiement en plusieurs fois.
          instalments: before.find((b) => b.name === t.name)?.instalments,
        })),
      );
    });
    return this.getMine(organizationId, id);
  }

  async setCover(
    organizationId: string,
    id: string,
    input: Buffer | undefined,
  ) {
    await this.getMine(organizationId, id);
    const cover = await this.covers.save(input);
    let old: string | null;
    try {
      old = await this.db.transaction(async (tx) => {
        const event = await this.lockEditable(tx, organizationId, id);
        await tx
          .update(events)
          .set({
            coverFile: cover.file,
            coverWidth: cover.width,
            coverHeight: cover.height,
          })
          .where(eq(events.id, id));
        return event.coverFile;
      });
    } catch (error) {
      await this.covers.remove(cover.file);
      throw error;
    }
    if (old) await this.covers.remove(old);
    return this.getMine(organizationId, id);
  }

  async submit(organizationId: string, id: string) {
    checkReady(await this.getMine(organizationId, id));
    await this.move(id, ['draft', 'rejected'], {
      status: 'submitted',
      submittedAt: new Date(),
      rejectionReason: null,
    });
    return this.getMine(organizationId, id);
  }

  /** Mise en ligne directe d'un événement du super admin. */
  async publishMine(
    organizationId: string,
    id: string,
    userId: string,
    notify = true,
  ) {
    const event = await this.getMine(organizationId, id);
    checkReady(event);
    checkHall(event);
    const now = new Date();
    await this.move(id, ['draft', 'rejected'], {
      status: 'published',
      submittedAt: now,
      publishedAt: now,
      reviewedBy: userId,
      rejectionReason: null,
      announceAt: await announceAt(this.db, event, notify),
    });
    return this.getMine(organizationId, id);
  }

  /** Remet l'événement en brouillon pour le corriger ; il quitte le site public. */
  async withdraw(organizationId: string, id: string) {
    await this.getMine(organizationId, id);
    await this.move(id, ['submitted', 'published'], { status: 'draft' });
    return this.getMine(organizationId, id);
  }

  // ---------- Administration ----------
  /** Tout, sauf les brouillons des autres : ils ne sont visibles que d'eux. */
  async listForAdmin(organizationId: string | null) {
    const rows = await this.withSales(
      await this.find(visibleTo(organizationId), asc(events.startsAt)),
    );
    return rows.map((e) => ({
      ...e,
      mine: e.organizationId === organizationId,
    }));
  }

  async getForAdmin(organizationId: string | null, id: string) {
    const [event] = await this.withSales(
      await this.find(and(eq(events.id, id), visibleTo(organizationId))),
    );
    if (!event) throw new NotFoundException('Événement introuvable.');
    const mine = event.organizationId === organizationId;
    if (!event.venueId) return { ...event, mine, sameDay: [] };
    // Un bâtiment ne reçoit qu'un événement par jour, quelle que soit la fiche.
    const here = alias(venues, 'here');
    const sameDay = await this.db
      .select({
        title: events.title,
        organization: organizations.name,
        hall: venues.name,
      })
      .from(events)
      .innerJoin(organizations, eq(organizations.id, events.organizationId))
      .innerJoin(venues, eq(venues.id, events.venueId))
      .where(
        and(
          ne(events.id, id),
          eq(
            venues.building,
            this.db
              .select({ building: here.building })
              .from(here)
              .where(eq(here.id, event.venueId)),
          ),
          inArray(events.status, ['submitted', 'published']),
          sql`(${events.startsAt} at time zone 'UTC')::date = (${event.startsAt.toISOString()}::timestamptz at time zone 'UTC')::date`,
        ),
      );
    return {
      ...event,
      mine,
      sameDay,
    };
  }

  /** `notify` : prévenir les téléphones qui veulent les nouveautés. */
  async publish(id: string, adminId: string, notify = true) {
    const [event] = await this.find(eq(events.id, id));
    if (!event) throw new NotFoundException('Événement introuvable.');
    checkReady(event);
    checkHall(event);
    await this.move(id, ['submitted'], {
      status: 'published',
      publishedAt: new Date(),
      reviewedBy: adminId,
      announceAt: await announceAt(this.db, event, notify),
    });
    return { ok: true };
  }

  async reject(id: string, adminId: string, reason: string) {
    await this.move(id, ['submitted', 'published'], {
      status: 'rejected',
      rejectionReason: reason,
      reviewedBy: adminId,
    });
    return { ok: true };
  }

  /** Ouvre ou ferme la vente, ou programme son ouverture. L'organisateur règle ses événements, l'administration tous. */
  async setSales(id: string, dto: SalesDto, organizationId?: string) {
    const opensAt = !dto.open && dto.opensAt ? new Date(dto.opensAt) : null;
    if (opensAt && opensAt <= new Date())
      throw new BadRequestException(
        'Choisissez une date d’ouverture à venir, ou ouvrez la vente maintenant.',
      );
    const mine = and(
      eq(events.id, id),
      eq(events.status, 'published'),
      organizationId !== undefined
        ? eq(events.organizationId, organizationId)
        : undefined,
    );
    const [done] = await this.db
      .update(events)
      .set({ salesOpen: dto.open, salesOpenAt: opensAt })
      .where(
        and(
          mine,
          opensAt
            ? sql`${events.startsAt} > ${opensAt.toISOString()}::timestamptz`
            : undefined,
        ),
      )
      .returning({
        salesOpen: events.salesOpen,
        salesOpenAt: events.salesOpenAt,
      });
    if (done) return done;
    if (opensAt && (await this.find(mine)).length)
      throw new BadRequestException(
        'La vente doit ouvrir avant le début de l’événement.',
      );
    throw new NotFoundException('Cet événement n’est plus en ligne.');
  }

  /** Reporte ou déplace un événement en ligne. Les notifications partent au passage suivant de `PushService`. */
  async reschedule(id: string, dto: MoveDto) {
    const dates = parseDates(dto);
    return this.db.transaction(async (tx) => {
      const [event] = await tx
        .select()
        .from(events)
        .where(eq(events.id, id))
        .for('update');
      if (event?.status !== 'published')
        throw new NotFoundException('Cet événement n’est plus en ligne.');
      if (event.salesOpenAt && event.salesOpenAt >= dates.startsAt)
        throw new BadRequestException(
          'La vente doit ouvrir avant le début de l’événement.',
        );
      const [inside] = await tx
        .select({ id: checkins.id })
        .from(checkins)
        .innerJoin(orderSeats, eq(orderSeats.id, checkins.seatId))
        .where(and(eq(orderSeats.eventId, id), eq(checkins.accepted, true)))
        .limit(1);
      if (inside)
        throw new ConflictException(
          'Des personnes sont déjà entrées : l’événement ne peut plus être déplacé.',
        );
      const place = dto.place && (await this.newPlace(tx, event, dto.place));
      const [done] = await tx
        .update(events)
        .set({ ...dates, ...place })
        .where(eq(events.id, id))
        .returning();
      const day = (d: Date) => d.toISOString().slice(0, 10);
      if (event.startsAt.getTime() !== done.startsAt.getTime() || place)
        await moveAll(
          tx,
          done,
          day(event.startsAt) !== day(done.startsAt) ||
            event.venueId !== done.venueId ||
            event.placeName !== done.placeName ||
            event.placeCommune !== done.placeCommune,
        );
      // Le QR code repart en attente : son arrivée sera de nouveau annoncée.
      const { revealAt } = await protectionOf(tx, done);
      if (revealAt > new Date())
        await tx
          .update(pushDevices)
          .set({ revealedAt: null })
          .where(
            inArray(
              pushDevices.orderId,
              tx
                .select({ id: orders.id })
                .from(orders)
                .where(eq(orders.eventId, id)),
            ),
          );
      return { startsAt: done.startsAt, doorsAt: done.doorsAt };
    });
  }

  /**
   * Annulation définitive, en un seul geste : vente fermée, billets sans valeur,
   * paiements à rembourser. Les clients sont prévenus ensuite, à part.
   */
  async cancel(id: string, reason: string) {
    return this.db.transaction(async (tx) => {
      // Le verrou attend les achats et les paiements en cours sur cet événement.
      const [event] = await tx
        .select()
        .from(events)
        .where(eq(events.id, id))
        .for('update');
      if (event?.status !== 'published')
        throw new NotFoundException('Cet événement n’est plus en ligne.');
      const [inside] = await tx
        .select({ id: checkins.id })
        .from(checkins)
        .innerJoin(orderSeats, eq(orderSeats.id, checkins.seatId))
        .where(and(eq(orderSeats.eventId, id), eq(checkins.accepted, true)))
        .limit(1);
      if (inside)
        throw new ConflictException(
          'Des personnes sont déjà entrées : l’événement ne peut plus être annulé.',
        );
      await tx
        .update(events)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelReason: reason,
          salesOpen: false,
          salesOpenAt: null,
          featured: false,
        })
        .where(eq(events.id, id));
      // D'abord les paiements en plusieurs fois : ils ont leurs propres règles.
      const plans = await closeAll(tx, id);
      await cancelResales(tx, id);
      const closed = await tx
        .update(orders)
        .set({ status: 'cancelled' })
        .where(
          and(
            eq(orders.eventId, id),
            inArray(orders.status, ['pending', 'paid', 'resale']),
          ),
        )
        .returning({ paidAt: orders.paidAt });
      const mine = tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.eventId, id));
      await tx
        .update(orderSeats)
        .set({ active: false })
        .where(eq(orderSeats.eventId, id));
      const refunds = await tx
        .update(payments)
        .set({ status: 'refund_due' })
        .where(
          and(
            inArray(payments.orderId, mine),
            eq(payments.status, 'succeeded'),
            // Déjà réglé avec les versements : rien à rendre dessus.
            isNull(payments.refundXof),
          ),
        )
        .returning({ amountXof: payments.amountXof });
      return {
        orders: closed.filter((o) => o.paidAt).length + plans.count,
        refundCount: refunds.length + plans.refundCount,
        refundXof:
          plans.refundXof + refunds.reduce((n, r) => n + r.amountXof, 0),
      };
    });
  }

  /** Une salle du catalogue si le nom correspond, sinon un lieu saisi à la main. */
  private async newPlace(
    tx: Tx,
    event: typeof events.$inferSelect,
    { name, commune }: { name: string; commune: string },
  ) {
    const [known] = await tx
      .select({ id: venues.id })
      .from(venues)
      .where(and(eq(venues.name, name), eq(venues.commune, commune)));
    if (known && known.id === event.venueId) return {};
    if (event.plan.placement !== 'libre')
      throw new BadRequestException(
        'Les places sont numérotées : elles ne valent que dans cette salle.',
      );
    if (!known && event.placeName === name && event.placeCommune === commune)
      return {};
    // Les portes réglées étaient celles de l'ancien lieu.
    return known
      ? { venueId: known.id, placeName: null, placeCommune: null, portes: null }
      : {
          venueId: null,
          placeName: name,
          placeCommune: commune,
          portes: null,
        };
  }

  /** Places gardées pour des billets papier, y compris quand la vente a commencé. */
  /** `organizationId` vide : le super admin. */
  async setPaper(organizationId: string | null, id: string, input: unknown) {
    await this.db.transaction(async (tx) => {
      // Le verrou attend les achats en cours : aucune place n'est à la fois vendue et gardée.
      const [event] = await tx
        .select()
        .from(events)
        .where(
          and(
            eq(events.id, id),
            organizationId === null
              ? undefined
              : eq(events.organizationId, organizationId),
          ),
        )
        .for('update');
      if (!event) throw new NotFoundException('Événement introuvable.');
      if (event.plan.placement === 'libre')
        throw new BadRequestException(
          'Les places ne sont pas numérotées : changez plutôt le nombre de places en vente.',
        );
      const { plan, zones } = event;
      const paper = checkPapier(plan, input);
      const types = await tx
        .select()
        .from(ticketTypes)
        .where(eq(ticketTypes.eventId, id))
        .orderBy(asc(ticketTypes.position));
      const room = onlineRoom(plan, zones, paper, types);
      const online = onSale(plan, zones, paper);
      const busy = await tx
        .select({ seat: orderSeats.seat })
        .from(orderSeats)
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .where(
          and(
            eq(orderSeats.eventId, id),
            eq(orderSeats.active, true),
            or(eq(orders.status, 'paid'), gt(orders.expiresAt, new Date())),
          ),
        );
      const sold = busy.filter((b) => !online.has(b.seat));
      if (sold.length)
        throw new ConflictException(
          `${sold.length > 1 ? `${sold.length} de ces places sont déjà vendues` : 'Une de ces places est déjà vendue'} en ligne : ${sold
            .slice(0, 3)
            .map((s) => placeLabel(s.seat).text)
            .join(' ; ')}.`,
        );
      const printed = await tx
        .select({ seat: orderSeats.seat })
        .from(orderSeats)
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .where(
          and(
            eq(orderSeats.eventId, id),
            eq(orderSeats.active, true),
            eq(orders.status, 'paper'),
          ),
        );
      const out = printed.filter((p) => online.has(p.seat)).length;
      if (out)
        throw new ConflictException(
          `${out > 1 ? `${out} de ces places ont un billet papier imprimé` : 'Une de ces places a un billet papier imprimé'}. Annulez d’abord ces billets dans « Vendre sur papier ».`,
        );
      await tx.update(events).set({ paper }).where(eq(events.id, id));
      for (const t of types)
        await tx
          .update(ticketTypes)
          .set({ capacity: room[t.position] })
          .where(eq(ticketTypes.id, t.id));
    });
    const [done] = await this.withSales(await this.find(eq(events.id, id)));
    return done;
  }

  async setPortes(organizationId: string, id: string, input: unknown) {
    const { plan, ticketTypes: types } = await this.getMine(organizationId, id);
    const portes = checkPortesEvenement(plan, input, types.length);
    await this.db.update(events).set({ portes }).where(eq(events.id, id));
    return this.detail(organizationId, id);
  }

  /** Plusieurs événements peuvent être à la une : l'app en montre un au hasard. */
  async setFeatured(id: string, featured: boolean) {
    const [done] = await this.db
      .update(events)
      .set({ featured })
      .where(
        and(
          eq(events.id, id),
          featured ? eq(events.status, 'published') : undefined,
        ),
      )
      .returning({ featured: events.featured });
    if (!done)
      throw new NotFoundException('Cet événement n’est plus en ligne.');
    return done;
  }

  /** Taux propre à l'événement, en pourcentage ; `null` pour suivre celui de l'organisateur ou le taux par défaut. */
  async setCommission(id: string, percent: number | null) {
    const [done] = await this.db
      .update(events)
      .set({ commissionBp: percent === null ? null : toBp(percent) })
      .where(eq(events.id, id))
      .returning({ commissionBp: events.commissionBp });
    if (!done) throw new NotFoundException('Événement introuvable.');
    return {
      percent: done.commissionBp === null ? null : toPercent(done.commissionBp),
    };
  }

  /** Plafond de billets sans commission ; `null` pour suivre le plafond général. */
  async setFreeTickets(id: string, max: number | null) {
    const [done] = await this.db
      .update(events)
      .set({ freeMax: max })
      .where(eq(events.id, id))
      .returning({ max: events.freeMax });
    if (!done) throw new NotFoundException('Événement introuvable.');
    return done;
  }

  /** Réductions de l'organisateur ; `null` pour suivre le réglage général. */
  async setPromosAllowed(id: string, allowed: boolean | null) {
    const [done] = await this.db
      .update(events)
      .set({ promosAllowed: allowed })
      .where(eq(events.id, id))
      .returning({ allowed: events.promosAllowed });
    if (!done) throw new NotFoundException('Événement introuvable.');
    return done;
  }

  async setEmailRequired(id: string, emailRequired: boolean | null) {
    const [done] = await this.db
      .update(events)
      .set({ emailRequired })
      .where(eq(events.id, id))
      .returning({ emailRequired: events.emailRequired });
    if (!done) throw new NotFoundException('Événement introuvable.');
    return done;
  }

  /** Billets renforcés ou non, et heure du QR code ; `null` : le réglage général. */
  async setProtection(
    id: string,
    set: { secured: boolean | null; revealHours: number | null },
  ) {
    const [done] = await this.db
      .update(events)
      .set({
        secured: set.secured,
        revealHours: set.revealHours,
        protectionAt: new Date(),
      })
      .where(eq(events.id, id))
      .returning({ secured: events.secured, revealHours: events.revealHours });
    if (!done) throw new NotFoundException('Événement introuvable.');
    return done;
  }

  // ---------- Outils ----------
  /** Vue publique, avec ce qui reste à vendre : une tendance, jamais le nombre. */
  private async withStock(rows: Row[]) {
    const busy = rows.length
      ? await this.db
          .select({ eventId: orderSeats.eventId, seats: count() })
          .from(orderSeats)
          .innerJoin(orders, eq(orders.id, orderSeats.orderId))
          .where(
            and(
              eq(orderSeats.active, true),
              or(eq(orders.status, 'paid'), gt(orders.expiresAt, new Date())),
              inArray(
                orderSeats.eventId,
                rows.map((e) => e.id),
              ),
            ),
          )
          .groupBy(orderSeats.eventId)
      : [];
    const general = await defaultRules(this.db);
    return rows.map((e) => {
      const rules = e.instalmentRules ?? general;
      const open =
        rules.allowed &&
        daysUntil(deadlineOf(rules, e.startsAt)) >= rules.minDays;
      const room = e.ticketTypes.reduce((n, t) => n + t.capacity, 0);
      const left = room - (busy.find((b) => b.eventId === e.id)?.seats ?? 0);
      return {
        ...toPublic(e),
        ticketTypes: e.ticketTypes.map((t) => ({
          name: t.name,
          priceXof: t.priceXof,
          color: t.color,
          /** Payable en plusieurs fois en ce moment. */
          instalments:
            open && !!t.instalments && t.priceXof >= rules.minPriceXof,
        })),
        stock: left <= 0 ? 'none' : left <= room * FEW ? 'few' : 'many',
      };
    });
  }

  /** Ajoute les places vendues et le montant, au total et par catégorie. */
  private async withSales(list: Row[]) {
    const sales = list.length
      ? await this.db
          .select({
            eventId: orderSeats.eventId,
            category: orderSeats.category,
            seats: count(),
            xof: sum(orderSeats.priceXof).mapWith(Number),
          })
          .from(orderSeats)
          .innerJoin(orders, eq(orders.id, orderSeats.orderId))
          .where(
            and(
              eq(orders.status, 'paid'),
              inArray(
                orderSeats.eventId,
                list.map((e) => e.id),
              ),
            ),
          )
          .groupBy(orderSeats.eventId, orderSeats.category)
      : [];
    // Commission figée sur chaque commande payée : le total ne bouge pas quand un taux change.
    const paid = list.length
      ? await this.db
          .select({
            eventId: orders.eventId,
            xof: sum(orders.commissionXof).mapWith(Number),
          })
          .from(orders)
          .where(
            and(
              eq(orders.status, 'paid'),
              inArray(
                orders.eventId,
                list.map((e) => e.id),
              ),
            ),
          )
          .groupBy(orders.eventId)
      : [];
    const [rates, freeGeneral, promosGeneral, free] = await Promise.all([
      ratesOf(this.db, [...new Set(list.map((e) => e.organizationId))]),
      defaultFree(this.db),
      defaultPromos(this.db),
      freeUsed(
        this.db,
        list.map((e) => e.id),
      ),
    ]);
    return list.map((e) => {
      const own = sales.filter((s) => s.eventId === e.id);
      const revenueXof = own.reduce((n, s) => n + s.xof, 0);
      const followed = rates(e.organizationId);
      const commissionXof = paid.find((p) => p.eventId === e.id)?.xof ?? 0;
      return {
        ...e,
        sold: own.reduce((n, s) => n + s.seats, 0),
        revenueXof,
        /** Taux propre à l'événement (en %), vide s'il suit celui de l'organisateur ou le taux par défaut. */
        commissionPercent:
          e.commissionBp === null ? null : toPercent(e.commissionBp),
        /** Taux appliqué aux prochaines ventes (en %). */
        commissionRate: toPercent(e.commissionBp ?? followed.bp),
        /** Taux suivi sans taux propre (en %), et s'il vient de l'organisateur. */
        commissionFollowed: toPercent(followed.bp),
        commissionByOrganizer: followed.own,
        /** Billets sans commission : plafond appliqué, et déjà utilisés. */
        freeLimit: e.freeMax ?? freeGeneral,
        freeUsed: free.get(e.id) ?? 0,
        /** Réductions permises par le super admin. */
        promosOn: e.promosAllowed ?? promosGeneral,
        commissionXof,
        netXof: revenueXof - commissionXof,
        ticketTypes: e.ticketTypes.map((t) => ({
          ...t,
          sold: own.find((s) => s.category === t.name)?.seats ?? 0,
        })),
      };
    });
  }

  /** Change d'état seulement depuis un état permis. */
  private async move(
    id: string,
    from: Status[],
    set: Partial<typeof events.$inferInsert>,
  ) {
    await this.db.transaction(async (tx) => {
      const [event] = await tx
        .select({ status: events.status })
        .from(events)
        .where(eq(events.id, id))
        .for('update');
      if (!event || !from.includes(event.status))
        throw new ConflictException(
          'L’état de cet événement a changé. Rechargez la page.',
        );
      if (event.status === 'published') {
        const [busy] = await tx
          .select({ id: orderSeats.id })
          .from(orderSeats)
          .innerJoin(orders, eq(orders.id, orderSeats.orderId))
          .where(
            and(
              eq(orderSeats.eventId, id),
              eq(orderSeats.active, true),
              // Des billets papier imprimés comptent autant que des ventes.
              or(
                inArray(orders.status, ['paid', 'paper']),
                gt(orders.expiresAt, new Date()),
              ),
            ),
          )
          .limit(1);
        const [plan] = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(and(eq(orders.eventId, id), eq(orders.status, 'plan')))
          .limit(1);
        if (busy || plan)
          throw new ConflictException(
            'Des places sont déjà vendues ou en cours d’achat : cet événement ne peut plus être retiré.',
          );
      }
      await tx.update(events).set(set).where(eq(events.id, id));
    });
  }

  private async lockEditable(tx: Tx, organizationId: string, id: string) {
    const [event] = await tx
      .select()
      .from(events)
      .where(and(eq(events.id, id), eq(events.organizationId, organizationId)))
      .for('update');
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (event.status !== 'draft' && event.status !== 'rejected')
      throw new ConflictException(
        'Remettez l’événement en brouillon pour le modifier.',
      );
    return event;
  }

  /** Lieu choisi, avec les catégories de l'organisateur : sur le plan, ou en nombre de places. */
  private async hall(tx: Tx, dto: EventDto) {
    const list = dto.ticketTypes;
    const elsewhere = dto.freeSeating ? dto.place : undefined;
    const [venue] = elsewhere
      ? []
      : await tx
          .select({ plan: venues.plan })
          .from(venues)
          .where(eq(venues.id, dto.venueId!));
    if (!venue && !elsewhere)
      throw new BadRequestException('Choisissez une salle.');
    const where = {
      venueId: elsewhere ? null : dto.venueId,
      placeName: elsewhere?.name ?? null,
      placeCommune: elsewhere?.commune ?? null,
    };
    const types = (room: number[]) => (eventId: string) =>
      list.map(({ name, priceXof, color }, position) => ({
        eventId,
        position,
        name,
        priceXof,
        color,
        capacity: room[position],
      }));
    if (dto.freeSeating) {
      const room = list.map((t) => t.capacity ?? 0);
      const none = list.find((_, i) => !room[i]);
      if (none)
        throw new BadRequestException(
          `Indiquez le nombre de places de « ${none.name} ».`,
        );
      if (room.reduce((n, x) => n + x, 0) > MAX_LIBRES)
        throw new BadRequestException(
          `Un événement compte ${MAX_LIBRES} places au maximum.`,
        );
      const libre = planLibre(room);
      return {
        where,
        ...libre,
        paper: {},
        portes: checkPortesEvenement(libre.plan, dto.portes, list.length),
        types: types(room),
      };
    }
    const { plan } = venue;
    const zones = checkZones(plan, dto.zones, list.length);
    const room = capacities(plan, zones, list.length);
    const empty = list.find((_, i) => !room[i]);
    if (empty)
      throw new BadRequestException(
        `Attribuez des places à « ${empty.name} » sur le plan.`,
      );
    const paper = checkPapier(plan, dto.paper);
    return {
      where,
      plan,
      zones,
      paper,
      portes: checkPortesEvenement(plan, dto.portes, list.length),
      types: types(onlineRoom(plan, zones, paper, list)),
    };
  }

  private async find(where: SQL | undefined, order?: SQL) {
    const rows = await this.db
      .select({
        event: events,
        venueName: placeName,
        commune: placeCommune,
        organization: organizations.name,
        // Des places non numérotées ne dépendent d'aucun plan de salle.
        hallConfirmed: sql<boolean>`${isFree} or ${venues.confirmed}`,
        hallUnchanged: sql<boolean>`${isFree} or ${events.plan} = ${venues.plan}`,
      })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .innerJoin(organizations, eq(organizations.id, events.organizationId))
      .where(where)
      .orderBy(...(order ? [order] : []));
    const list = rows.length
      ? await this.db
          .select()
          .from(ticketTypes)
          .where(
            inArray(
              ticketTypes.eventId,
              rows.map((r) => r.event.id),
            ),
          )
          .orderBy(asc(ticketTypes.position))
      : [];
    return rows.map(({ event, ...rest }) => ({
      ...event,
      plan: planOf(event),
      ...saleOf(event),
      ...rest,
      ticketTypes: list.filter((t) => t.eventId === event.id),
    }));
  }
}

/** Places en ligne de chaque catégorie, une fois retirées celles des billets papier. */
function onlineRoom(
  plan: Plan,
  zones: Zones,
  paper: Papier,
  types: { name: string }[],
) {
  const room = capacities(plan, zones, types.length, paper);
  const none = types.find((_, i) => !room[i]);
  if (none)
    throw new BadRequestException(
      `« ${none.name} » n’a plus de place en ligne. Gardez-en au moins une, ou retirez cette catégorie du plan.`,
    );
  return room;
}

const visibleTo = (organizationId: string | null) =>
  or(
    ne(events.status, 'draft'),
    organizationId ? eq(events.organizationId, organizationId) : undefined,
  );

function checkReady(event: Row) {
  if (!event.coverFile)
    throw new BadRequestException('Ajoutez d’abord votre affiche.');
  if (event.startsAt <= new Date())
    throw new BadRequestException('La date de l’événement est déjà passée.');
  if (!event.hallUnchanged)
    throw new BadRequestException(
      'Le plan de la salle a changé. L’événement doit être modifié et enregistré à nouveau.',
    );
}

/** On ne vend pas les places d'une salle dont le plan n'est pas vérifié. */
function checkHall(event: Row) {
  if (!event.hallConfirmed)
    throw new BadRequestException(
      `Le plan de « ${event.venueName} » n’est pas encore vérifié. Confirmez-le dans « Salles » avant de publier.`,
    );
}

function parseDates(dto: { startsAt: string; doorsAt: string }) {
  const startsAt = new Date(dto.startsAt);
  const doorsAt = new Date(dto.doorsAt);
  if (startsAt <= new Date())
    throw new BadRequestException('Choisissez une date à venir.');
  if (doorsAt > startsAt)
    throw new BadRequestException(
      'Les portes doivent ouvrir avant le début de l’événement.',
    );
  return { startsAt, doorsAt };
}

type Row = Awaited<ReturnType<EventsService['getMine']>>;
/** Seuls ces champs sortent sur le site public. */
const toPublic = (e: Row) => ({
  slug: e.slug,
  title: e.title,
  category: e.category,
  description: e.description,
  venueName: e.venueName,
  commune: e.commune,
  organization: e.organization,
  startsAt: e.startsAt,
  doorsAt: e.doorsAt,
  coverFile: e.coverFile,
  coverWidth: e.coverWidth,
  coverHeight: e.coverHeight,
  plan: e.plan,
  zones: e.zones,
  salesOpen: e.salesOpen,
  salesOpenAt: e.salesOpenAt,
  publishedAt: e.publishedAt,
  featured: e.featured,
  /** Vide, sauf si l'événement est annulé. */
  cancelled: e.status === 'cancelled' ? e.cancelReason : null,
});
