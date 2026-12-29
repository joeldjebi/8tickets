import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { AuthService, type CurrentUser } from '../auth/auth.service.js';
import { DB, type Database } from '../db/db.module.js';
import {
  type Change,
  events,
  organizations,
  partnerEvents,
  partners,
} from '../db/schema.js';
import { PartnerMail } from '../mail/mails-gestion.js';
import { digest, hintOf, newKey, seal, unseal } from './key.js';
import type { PartnerDto } from './partners.dto.js';

/** Durée du lien envoyé par e-mail. */
const HOURS = 48;
const GONE =
  'Ce lien n’est plus valable. Demandez à 8Tickets de vous renvoyer l’e-mail.';
type Partner = typeof partners.$inferSelect;

/** Structures habilitées à scanner avec leur propre app. Réservé au super admin. */
@Injectable()
export class PartnersService {
  private readonly log = new Logger('Partenaires');
  private readonly secret: string;
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly mailer: Mailer,
    config: ConfigService,
  ) {
    this.secret = config.get<string>('PARTNER_KEY_SECRET') ?? '';
  }

  async list() {
    const [list, allowed, counts, choices] = await Promise.all([
      // Ni la clé, ni son empreinte, ni le lien : on nomme ce qui sort.
      this.db
        .select({
          id: partners.id,
          name: partners.name,
          contact: partners.contact,
          email: partners.email,
          allEvents: partners.allEvents,
          hint: partners.keyHint,
          keyAt: partners.keyAt,
          blockedAt: partners.blockedAt,
          lastUsedAt: partners.lastUsedAt,
          sentAt: partners.sentAt,
          linkUntil: partners.linkExpiresAt,
          linkOpenedAt: partners.linkOpenedAt,
        })
        .from(partners)
        .orderBy(asc(partners.createdAt)),
      this.db.select().from(partnerEvents),
      this.db
        .execute<{ id: string; entered: number; refused: number }>(
          sql`
        select g.partner_id as id,
               coalesce(sum((select count(*) from checkins c where c.gate_id = g.id and c.accepted)), 0)::int as entered,
               coalesce(sum((select count(*) from checkins c where c.gate_id = g.id and not c.accepted and c.cancelled_at is null)
                 + (select count(*) from refusals r where r.gate_id = g.id)), 0)::int as refused
          from gates g where g.partner_id is not null group by 1`,
        )
        .then((r) => r.rows),
      this.db
        .select({
          id: events.id,
          title: events.title,
          startsAt: events.startsAt,
          organization: organizations.name,
        })
        .from(events)
        .innerJoin(organizations, eq(organizations.id, events.organizationId))
        .where(
          and(
            eq(events.status, 'published'),
            gt(events.startsAt, new Date(Date.now() - 86_400_000)),
          ),
        )
        .orderBy(asc(events.startsAt)),
    ]);
    return {
      list: list.map((p) => ({
        ...p,
        events: allowed
          .filter((a) => a.partnerId === p.id)
          .map((a) => a.eventId),
        entered: counts.find((c) => c.id === p.id)?.entered ?? 0,
        refused: counts.find((c) => c.id === p.id)?.refused ?? 0,
      })),
      choices,
    };
  }

  async create(me: CurrentUser, dto: PartnerDto) {
    const id = randomUUID();
    const key = this.make(id);
    await this.db.transaction(async (tx) => {
      await tx.insert(partners).values({
        id,
        name: dto.name,
        contact: dto.contact,
        email: dto.email,
        allEvents: dto.allEvents,
        ...key,
      });
      await this.allow(tx, id, dto);
    });
    await this.note(me, 'Partenaire de scan créé', dto.name, [
      { what: 'E-mail', before: null, after: dto.email },
      { what: 'Événements', before: null, after: await this.names(id) },
    ]);
    return this.mail(me, await this.find(id));
  }

  async update(me: CurrentUser, id: string, dto: PartnerDto) {
    const before = await this.find(id);
    const names = await this.names(id);
    await this.db.transaction(async (tx) => {
      await tx
        .update(partners)
        .set({
          name: dto.name,
          contact: dto.contact,
          email: dto.email,
          allEvents: dto.allEvents,
          // L'ancienne adresse ne doit plus pouvoir ouvrir la clé.
          ...(dto.email !== before.email && CLOSED),
        })
        .where(eq(partners.id, id));
      await this.allow(tx, id, dto);
    });
    const changes = [
      { what: 'Nom', before: before.name, after: dto.name },
      { what: 'Contact', before: before.contact, after: dto.contact },
      { what: 'E-mail', before: before.email, after: dto.email },
      { what: 'Événements', before: names, after: await this.names(id) },
    ].filter((c) => c.before !== c.after);
    if (changes.length)
      await this.note(me, 'Partenaire de scan modifié', dto.name, changes);
    return { ...(await this.list()), sent: null };
  }

  async send(me: CurrentUser, id: string) {
    const partner = await this.find(id);
    if (partner.blockedAt)
      throw new BadRequestException('Remettez d’abord cet accès en service.');
    return this.mail(me, partner);
  }

  /** L'ancienne clé s'arrête tout de suite ; la nouvelle part par e-mail. */
  async rotate(me: CurrentUser, id: string) {
    const partner = await this.find(id);
    if (partner.blockedAt)
      throw new BadRequestException('Remettez d’abord cet accès en service.');
    await this.db
      .update(partners)
      .set({ ...this.make(id), ...CLOSED })
      .where(eq(partners.id, id));
    await this.note(me, 'Clé de partenaire changée', partner.name);
    return this.mail(me, partner);
  }

  async block(me: CurrentUser, id: string, blocked: boolean) {
    const partner = await this.find(id);
    if (!!partner.blockedAt !== blocked) {
      await this.db
        .update(partners)
        .set({
          blockedAt: blocked ? new Date() : null,
          ...(blocked && CLOSED),
        })
        .where(eq(partners.id, id));
      await this.note(
        me,
        blocked ? 'Partenaire de scan coupé' : 'Partenaire remis en service',
        partner.name,
      );
    }
    return { ...(await this.list()), sent: null };
  }

  /** La clé en entier, contre le mot de passe du super admin. Chaque affichage est noté. */
  async reveal(me: CurrentUser, id: string, password: string) {
    await this.auth.confirm(me, password);
    const partner = await this.find(id);
    const key = this.open(partner);
    await this.note(me, 'Clé de partenaire affichée', partner.name);
    return { key };
  }

  // ---------- Côté partenaire : le lien reçu par e-mail ----------
  async read(token: string) {
    const p = await this.byLink(token);
    return { name: p.name, contact: p.contact, until: p.linkExpiresAt };
  }

  /** Demandée par un bouton : les robots qui visitent les liens d'un e-mail ne la voient pas. */
  async show(token: string) {
    const partner = await this.byLink(token);
    const key = this.open(partner);
    const [first] = await this.db
      .update(partners)
      .set({ linkOpenedAt: new Date() })
      .where(and(eq(partners.id, partner.id), isNull(partners.linkOpenedAt)))
      .returning({ id: partners.id });
    if (first)
      this.log.log(`Clé de « ${partner.name} » ouverte depuis l’e-mail.`);
    return { key };
  }

  private async byLink(token: string) {
    const [partner] = await this.db
      .select()
      .from(partners)
      .where(
        and(
          eq(partners.linkHash, digest(token)),
          gt(partners.linkExpiresAt, new Date()),
          isNull(partners.blockedAt),
        ),
      );
    if (!partner) throw new NotFoundException(GONE);
    return partner;
  }

  // ---------- Outils ----------
  private make(id: string) {
    this.ready();
    const key = newKey();
    return {
      keyHash: digest(key),
      keySealed: seal(key, this.secret, id),
      keyHint: hintOf(key),
      keyAt: new Date(),
    };
  }

  private open(partner: Partner) {
    this.ready();
    try {
      return unseal(partner.keySealed, this.secret, partner.id);
    } catch {
      throw new ServiceUnavailableException(
        'Cette clé ne peut plus être affichée. Utilisez « Changer la clé ».',
      );
    }
  }

  private ready() {
    if (!this.secret)
      throw new ServiceUnavailableException(
        'Il manque PARTNER_KEY_SECRET dans les réglages du serveur.',
      );
  }

  /** Un nouveau lien remplace le précédent. L'accès reste créé même si l'e-mail ne part pas. */
  private async mail(me: CurrentUser, partner: Partner) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    await this.db
      .update(partners)
      .set({
        linkHash: digest(token),
        linkExpiresAt: new Date(now + HOURS * 3_600_000),
        linkOpenedAt: null,
      })
      .where(eq(partners.id, partner.id));
    let sent = true;
    try {
      await this.mailer.send(PartnerMail, {
        to: { name: partner.contact, address: partner.email },
        data: { ...partner, token, hours: HOURS },
      });
      await this.db
        .update(partners)
        .set({ sentAt: new Date() })
        .where(eq(partners.id, partner.id));
      await this.note(me, 'Lien de la clé envoyé', partner.name, [
        { what: 'E-mail', before: null, after: partner.email },
      ]);
    } catch (e) {
      sent = false;
      this.log.error(`Clé de partenaire non envoyée : ${String(e)}`);
      await this.db
        .update(partners)
        .set(CLOSED)
        .where(eq(partners.id, partner.id));
    }
    return { ...(await this.list()), sent };
  }

  private async allow(
    tx: Parameters<Parameters<Database['transaction']>[0]>[0],
    id: string,
    dto: PartnerDto,
  ) {
    if (!dto.allEvents && !dto.events.length)
      throw new BadRequestException('Choisissez au moins un événement.');
    await tx.delete(partnerEvents).where(eq(partnerEvents.partnerId, id));
    if (dto.allEvents) return;
    const known = await tx
      .select({ id: events.id })
      .from(events)
      .where(inArray(events.id, dto.events));
    if (known.length !== dto.events.length)
      throw new BadRequestException('Un de ces événements n’existe plus.');
    await tx
      .insert(partnerEvents)
      .values(dto.events.map((eventId) => ({ partnerId: id, eventId })));
  }

  private async names(id: string) {
    const partner = await this.find(id);
    if (partner.allEvents) return 'Tous';
    const list = await this.db
      .select({ title: events.title })
      .from(partnerEvents)
      .innerJoin(events, eq(events.id, partnerEvents.eventId))
      .where(eq(partnerEvents.partnerId, id))
      .orderBy(asc(events.startsAt), asc(events.id));
    return list.map((e) => e.title).join(', ');
  }

  private async find(id: string) {
    const [row] = await this.db
      .select()
      .from(partners)
      .where(eq(partners.id, id));
    if (!row) throw new NotFoundException('Partenaire introuvable.');
    return row;
  }

  private note(
    me: CurrentUser,
    action: string,
    name: string,
    changes: Change[] = [],
  ) {
    return this.audit.write(me, {
      topic: 'portes',
      action: `${action} : ${name}`,
      changes,
    });
  }
}

/** Plus aucun lien d'e-mail n'ouvre la clé. */
const CLOSED = { linkHash: null, linkExpiresAt: null, linkOpenedAt: null };
