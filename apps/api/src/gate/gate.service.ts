import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import {
  and,
  asc,
  between,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { DB, type Database } from '../db/db.module.js';
import {
  checkins,
  events,
  gates,
  orders,
  orderSeats,
  passes,
  placeCommune,
  placeName,
  refusals,
  venues,
} from '../db/schema.js';
import { placeLabel } from '../halls/plan.js';
import { qrPath, qrSize } from '../orders/orders.service.js';
import { DeskMail } from '../mail/mails.js';
import { RetrievalService } from '../orders/retrieval.service.js';
import { masked } from '../passes/masked.js';
import { protectionOf } from '../passes/protection.js';
import {
  entryMessage,
  isFresh,
  rangeOf,
  readSeal,
  refOf,
  signedBy,
} from '../passes/seal.js';
import type {
  DeskDto,
  DeskEntryDto,
  GateDto,
  ScanDto,
  SyncDto,
  UndoDto,
} from './gate.dto.js';

const HOUR = 3_600_000;
/** On entre de 6 h avant l'ouverture des portes à 24 h après le début. */
export const opening = (e: { doorsAt: Date; startsAt: Date }) => {
  const opensAt = new Date(e.doorsAt.getTime() - 6 * HOUR),
    closesAt = new Date(e.startsAt.getTime() + 24 * HOUR),
    now = new Date();
  return { opensAt, closesAt, isOpen: opensAt <= now && now < closesAt };
};
/** Un partenaire peut renvoyer un scan sans réponse pendant ce temps. */
const REPLAY = 60_000;
/** Marge sur « depuis » : une vente ou un scan peut être enregistré un peu après son heure. */
const OVERLAP = 60_000;
/** Le téléphone reçoit des empreintes, jamais les codes : sa liste ne permet pas de fabriquer un billet. */
const print = (code: string) => createHash('sha256').update(code).digest('hex');
/** Seuls les billets payés entrent, et les billets papier imprimés par l'organisateur. */
const VALID = and(
  inArray(orders.status, ['paid', 'paper']),
  eq(orderSeats.active, true),
  // Remboursé par l'assurance : il n'ouvre plus rien tant qu'il n'est pas revendu.
  isNull(orderSeats.claimedAt),
);
/** Un billet papier garde son QR code fixe, même quand les autres tournent. */
const PAPER = sql<boolean>`${orders.status} = 'paper'`;

const HOLDER_EMAIL = sql<
  string | null
>`case when ${orderSeats.passId} is null then ${orders.email} else ${passes.email} end`;
const PIN_ATTEMPTS = 10;
const newPin = () => String(randomInt(10_000)).padStart(4, '0');
const ELSEWHERE =
  'Cet accès est déjà ouvert sur un autre téléphone. L’organisateur peut le libérer.';
/** Le téléphone lit `reason` : demander le code, ou s'arrêter. */
const locked = (reason: 'code' | 'ailleurs' | 'bloque', message: string) =>
  new ForbiddenException({ statusCode: 403, reason, message });
const REFUSED = new Set(['other', 'unknown', 'stale', 'moved', 'copy']);
/** Une porte est signalée quand elle refuse beaucoup, d'un coup. */
const ALERT = { minutes: 30, refused: 10, share: 0.25 };

const RECENT = (at: PgColumn, from: Date) =>
  sql<number>`count(*) filter (where ${at} >= ${from})`.mapWith(Number);

type Gate = Awaited<ReturnType<GateService['open']>>;
export interface ScanResult {
  id: string;
  /** `essai` : bon billet, mais le contrôle n'est pas ouvert, rien n'est enregistré. */
  status:
    | 'ok'
    | 'essai'
    | 'used'
    | 'other'
    | 'unknown'
    /** QR tournant périmé : une capture ou une photo. */
    | 'stale'
    /** Billet passé à une autre personne ou sur un autre téléphone. */
    | 'moved'
    /** Ancien QR code fixe, refusé pour un événement renforcé. */
    | 'copy';
  place?: string;
  category?: string;
  usedAt?: Date;
  gate?: string;
  /** Titre de l'autre événement. */
  event?: string;
  /** Entrée à annuler, pour un responsable. */
  entry?: string;
}

@Injectable()
export class GateService {
  private readonly site: string;
  constructor(
    @Inject(DB) private readonly db: Database,
    config: ConfigService,
    private readonly mailer: Mailer,
    private readonly codes: RetrievalService,
  ) {
    this.site = config.getOrThrow<string>('WEB_ORIGIN');
  }

  // ---------- Côté organisateur ----------
  async list(organizationId: string, eventId: string) {
    await this.mine(organizationId, eventId);
    const recent = new Date(Date.now() - ALERT.minutes * 60_000);
    const [rows, scans, refused, [{ total }]] = await Promise.all([
      this.db
        .select()
        .from(gates)
        .where(
          and(
            eq(gates.eventId, eventId),
            isNull(gates.revokedAt),
            // Leurs entrées sont dans les totaux, mais ils n'ont pas de lien.
            isNull(gates.partnerId),
          ),
        )
        .orderBy(asc(gates.createdAt)),
      this.db
        .select({
          gateId: checkins.gateId,
          accepted: checkins.accepted,
          n: count(),
          recent: RECENT(checkins.createdAt, recent),
        })
        .from(checkins)
        .innerJoin(gates, eq(gates.id, checkins.gateId))
        // Une entrée annulée n'est ni une entrée ni un refus.
        .where(and(eq(gates.eventId, eventId), isNull(checkins.cancelledAt)))
        .groupBy(checkins.gateId, checkins.accepted),
      this.db
        .select({
          gateId: refusals.gateId,
          n: count(),
          recent: RECENT(refusals.createdAt, recent),
        })
        .from(refusals)
        .innerJoin(gates, eq(gates.id, refusals.gateId))
        .where(eq(gates.eventId, eventId))
        .groupBy(refusals.gateId),
      this.db
        .select({ total: count() })
        .from(orderSeats)
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .where(and(eq(orderSeats.eventId, eventId), VALID)),
    ]);
    const all = [...scans, ...refused.map((r) => ({ ...r, accepted: false }))];
    const sum = (
      accepted: boolean,
      gateId?: string,
      what: 'n' | 'recent' = 'n',
    ) =>
      all
        .filter(
          (s) => s.accepted === accepted && (!gateId || s.gateId === gateId),
        )
        .reduce((n, s) => n + s[what], 0);
    return {
      total,
      // Un accès coupé garde ses entrées dans le total.
      entered: sum(true),
      refused: sum(false),
      gates: rows.map((g) => {
        const url = `${this.site}/controle/${g.token}`;
        const bad = sum(false, g.id, 'recent'),
          good = sum(true, g.id, 'recent');
        return {
          id: g.id,
          name: g.name,
          url,
          /** Dessiné sur `qrSize` × `qrSize` modules. */
          qr: qrPath(url),
          qrSize: qrSize(url),
          lastSeenAt: g.lastSeenAt,
          entered: sum(true, g.id),
          refused: sum(false, g.id),
          lead: g.lead,
          pin: g.pin,
          /** Déjà attaché à un téléphone. */
          taken: !!g.deviceHash,
          blocked: !g.deviceHash && g.pinAttempts >= PIN_ATTEMPTS,
          /** Refus de la dernière demi-heure, s'ils sont anormalement nombreux. */
          alert:
            bad >= ALERT.refused && bad >= (bad + good) * ALERT.share ? bad : 0,
        };
      }),
    };
  }

  async create(
    organizationId: string,
    eventId: string,
    { name, lead }: GateDto,
  ) {
    const event = await this.mine(organizationId, eventId);
    if (event.status !== 'published')
      throw new BadRequestException(
        'Mettez d’abord l’événement en ligne : il n’a pas encore de billets.',
      );
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(gates)
      .where(
        and(
          eq(gates.eventId, eventId),
          isNull(gates.revokedAt),
          isNull(gates.partnerId),
        ),
      );
    if (n >= 50)
      throw new BadRequestException('50 accès au maximum par événement.');
    await this.db.insert(gates).values({
      eventId,
      name,
      lead: !!lead,
      pin: newPin(),
      token: randomBytes(24).toString('base64url'),
    });
    return this.list(organizationId, eventId);
  }

  /** Détache l'accès de son téléphone et lui donne un nouveau code personnel. */
  async release(organizationId: string, eventId: string, id: string) {
    await this.mine(organizationId, eventId);
    await this.db
      .update(gates)
      .set({ deviceHash: null, pin: newPin(), pinAttempts: 0 })
      .where(this.agent(eventId, id));
    return this.list(organizationId, eventId);
  }

  async revoke(organizationId: string, eventId: string, id: string) {
    await this.mine(organizationId, eventId);
    await this.db
      .update(gates)
      .set({ revokedAt: new Date() })
      .where(this.agent(eventId, id));
    return this.list(organizationId, eventId);
  }

  /** Un accès d'agent : ceux des partenaires se règlent chez le super admin. */
  private agent(eventId: string, id: string) {
    return and(
      eq(gates.id, id),
      eq(gates.eventId, eventId),
      isNull(gates.partnerId),
    );
  }

  private async mine(organizationId: string, id: string) {
    const [event] = await this.db
      .select({ status: events.status })
      .from(events)
      .where(and(eq(events.id, id), eq(events.organizationId, organizationId)));
    if (!event) throw new NotFoundException('Événement introuvable.');
    return event;
  }

  // ---------- Côté agent ----------
  /** Première ouverture : le code personnel attache l'accès à ce téléphone, et à lui seul. */
  async unlock(token: string, pin: string) {
    const gate = await this.find(token);
    if (!gate.pin) return { device: null };
    // L'essai est compté avant d'être jugé : des envois simultanés n'en gagnent pas.
    const [tried] = await this.db
      .update(gates)
      .set({ pinAttempts: sql`${gates.pinAttempts} + 1` })
      .where(and(eq(gates.id, gate.id), lt(gates.pinAttempts, PIN_ATTEMPTS)))
      .returning();
    if (!tried)
      throw locked(
        'bloque',
        'Trop d’essais. Demandez un nouveau code à l’organisateur.',
      );
    if (tried.deviceHash) throw locked('ailleurs', ELSEWHERE);
    if (tried.pin !== pin)
      throw new BadRequestException('Ce code n’est pas le bon.');
    const device = randomBytes(24).toString('base64url');
    const [done] = await this.db
      .update(gates)
      .set({ deviceHash: print(device), pinAttempts: 0 })
      .where(
        and(
          eq(gates.id, gate.id),
          eq(gates.pin, pin),
          isNull(gates.deviceHash),
        ),
      )
      .returning({ id: gates.id });
    if (!done) throw locked('ailleurs', ELSEWHERE);
    return { device };
  }

  /** Enregistre les scans du téléphone et lui renvoie ce qui a changé depuis son dernier appel. */
  async sync(token: string, { since, scans, device }: SyncDto) {
    const gate = await this.open(token, device);
    // Avant les lectures : un changement simultané sera renvoyé la prochaine fois plutôt que perdu.
    const now = new Date();
    await this.db
      .update(gates)
      .set({ lastSeenAt: now })
      .where(eq(gates.id, gate.id));
    const results: ScanResult[] = [];
    for (const s of scans) results.push(await this.scan(gate, s));
    const from = since && new Date(new Date(since).getTime() - OVERLAP);
    const inEvent = eq(orderSeats.eventId, gate.event.id);
    const [tickets, entries, undone, gone] = await Promise.all([
      this.db
        .select({
          id: orderSeats.id,
          code: orderSeats.code,
          seat: orderSeats.seat,
          category: orderSeats.category,
          paper: PAPER,
          key: sql<
            string | null
          >`case when ${orderSeats.passId} is null then ${orders.deviceKey} else ${passes.deviceKey} end`,
        })
        .from(orderSeats)
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .leftJoin(passes, eq(passes.id, orderSeats.passId))
        .where(
          and(
            inEvent,
            VALID,
            from
              ? or(gte(orders.paidAt, from), gte(orderSeats.holderAt, from))
              : undefined,
          ),
        ),
      this.db
        .select({
          id: orderSeats.id,
          code: orderSeats.code,
          paper: PAPER,
          at: checkins.scannedAt,
          gate: gates.name,
        })
        .from(checkins)
        .innerJoin(orderSeats, eq(orderSeats.id, checkins.seatId))
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .innerJoin(gates, eq(gates.id, checkins.gateId))
        .where(
          and(
            inEvent,
            eq(checkins.accepted, true),
            from ? gte(checkins.createdAt, from) : undefined,
          ),
        ),
      // Sans « depuis », le téléphone repart d'une liste vide : rien à défaire.
      from
        ? this.db
            .select({
              id: orderSeats.id,
              code: orderSeats.code,
              paper: PAPER,
            })
            .from(checkins)
            .innerJoin(orderSeats, eq(orderSeats.id, checkins.seatId))
            .innerJoin(orders, eq(orders.id, orderSeats.orderId))
            .where(
              and(
                inEvent,
                gte(checkins.cancelledAt, from),
                // Entré à nouveau depuis : son entrée est dans la liste.
                sql`not exists (select 1 from checkins again where again.seat_id = ${orderSeats.id} and again.accepted)`,
              ),
            )
        : [],
      // Invitations reprises, billets remboursés par l'assurance et billets papier annulés : le téléphone les oublie.
      from
        ? this.db
            .select({
              id: orderSeats.id,
              code: orderSeats.code,
              paper: PAPER,
            })
            .from(orderSeats)
            .innerJoin(orders, eq(orders.id, orderSeats.orderId))
            .where(
              and(
                inEvent,
                or(
                  eq(orderSeats.active, false),
                  isNotNull(orderSeats.claimedAt),
                ),
                gte(orderSeats.holderAt, from),
              ),
            )
        : [],
    ]);
    const { opensAt, closesAt, isOpen, name, secured, lead } = gate;
    // Renforcé : une référence et une clé publique. Sinon, l'empreinte du code.
    const label = (t: { id: string; code: string; paper: boolean }) =>
      secured && !t.paper ? refOf(t.id) : print(t.code);
    return {
      now,
      gate: name,
      lead,
      secured,
      event: gate.event,
      opensAt,
      closesAt,
      isOpen,
      results,
      tickets: tickets.map((t) => [
        label(t),
        placeLabel(t.seat).text,
        t.category,
        ...(secured ? [t.key ?? ''] : []),
      ]),
      entries: entries.map((e) => [label(e), e.at, e.gate]),
      undone: undone.map(label),
      gone: gone.map(label),
    };
  }

  // ---------- Côté partenaire ----------
  /**
   * Un billet scanné par l'app d'un partenaire, avec les mêmes règles que nos agents.
   * Chaque partenaire a sa porte par événement : ses entrées se voient en direct.
   */
  async partnerScan(
    eventId: string,
    partner: { id: string; name: string },
    code: string,
    replay?: string,
  ) {
    const now = new Date();
    const [door] = await this.db
      .insert(gates)
      .values({
        eventId,
        partnerId: partner.id,
        name: partner.name,
        token: randomBytes(24).toString('base64url'),
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: [gates.partnerId, gates.eventId],
        set: { name: partner.name, lastSeenAt: now },
      })
      .returning({ token: gates.token });
    // Un numéro déjà vu ne vaut qu'un moment : sinon, un numéro toujours identique
    // laisserait entrer le même billet toute la soirée.
    const [seen] = replay
      ? await this.db.select().from(checkins).where(eq(checkins.id, replay))
      : [];
    const again =
      !seen ||
      (seen.accepted && now.getTime() - seen.createdAt.getTime() < REPLAY);
    return this.scan(await this.enter(door.token), {
      id: (again && replay) || randomUUID(),
      code,
      at: now.toISOString(),
    });
  }

  /** Annule une entrée faite par erreur : le billet peut resservir. */
  async undo(token: string, { entry, device }: UndoDto) {
    const gate = await this.lead(token, device);
    const [done] = await this.db
      .update(checkins)
      .set({ accepted: false, cancelledAt: new Date(), cancelledBy: gate.id })
      .where(
        and(
          eq(checkins.id, entry),
          eq(checkins.accepted, true),
          sql`${checkins.seatId} in (select id from order_seats where event_id = ${gate.event.id})`,
        ),
      )
      .returning({ id: checkins.id });
    if (!done) throw new ConflictException('Cette entrée est déjà annulée.');
    return { done: true };
  }

  // ---------- Guichet : entrer sans smartphone ----------
  /** Cherche les billets d'un acheteur et lui envoie un code. Le responsable ne voit pas ses coordonnées. */
  async desk(token: string, { contact, device }: DeskDto) {
    const gate = await this.lead(token, device);
    const digits = contact
      .replace(/\D/g, '')
      .replace(/^(00)?225(?=\d{10}$)/, '');
    const found = await this.held(
      gate.event.id,
      contact.includes('@')
        ? sql`${HOLDER_EMAIL} = ${contact}`
        : and(eq(orders.phone, digits), isNull(orderSeats.passId)),
    );
    if (!found.length)
      throw new NotFoundException(
        'Aucun billet pour cet événement avec ce numéro ou cette adresse.',
      );
    const emails = [...new Set(found.flatMap((t) => t.email ?? []))].slice(
      0,
      3,
    );
    if (!emails.length)
      throw new NotFoundException(
        'Ces billets ont été achetés sans adresse e-mail : impossible d’envoyer un code.',
      );
    const request = randomUUID();
    for (const email of emails)
      void this.codes.send(request, email, (code, minutes) =>
        this.mailer.send(DeskMail, {
          to: email,
          data: { code, minutes, title: gate.event.title },
        }),
      );
    return {
      request,
      sentTo: emails.map(masked),
      tickets: found.map((t) => t.shown),
    };
  }

  /** Avec le code reçu par l'acheteur, fait entrer les places choisies. */
  async deskEntry(
    token: string,
    request: string,
    { code, refs, device }: DeskEntryDto,
  ) {
    const gate = await this.lead(token, device);
    if (!gate.isOpen)
      throw new BadRequestException(
        'Le contrôle n’est pas encore ouvert, ou il est terminé.',
      );
    const email = await this.codes.verify(request, code);
    const mine = await this.held(
      gate.event.id,
      sql`${HOLDER_EMAIL} = ${email}`,
    );
    const chosen = mine.filter((t) => refs.includes(t.shown.ref));
    if (chosen.length !== refs.length)
      throw new BadRequestException(
        'Une de ces places n’est pas à la personne qui a reçu ce code.',
      );
    const entered = await this.db
      .insert(checkins)
      .values(
        chosen.map((t) => ({
          id: randomUUID(),
          seatId: t.id,
          gateId: gate.id,
          accepted: true,
          desk: true,
          scannedAt: new Date(),
        })),
      )
      .onConflictDoNothing()
      .returning({ seatId: checkins.seatId });
    return {
      entered: chosen
        .filter((t) => entered.some((e) => e.seatId === t.id))
        .map((t) => t.shown),
      refused: chosen
        .filter((t) => !entered.some((e) => e.seatId === t.id))
        .map((t) => t.shown),
    };
  }

  private async held(eventId: string, who: SQL | undefined) {
    const rows = await this.db
      .select({
        id: orderSeats.id,
        seat: orderSeats.seat,
        category: orderSeats.category,
        email: HOLDER_EMAIL,
        usedAt: checkins.scannedAt,
      })
      .from(orderSeats)
      .innerJoin(orders, eq(orders.id, orderSeats.orderId))
      .leftJoin(passes, eq(passes.id, orderSeats.passId))
      .leftJoin(
        checkins,
        and(eq(checkins.seatId, orderSeats.id), eq(checkins.accepted, true)),
      )
      .where(and(eq(orderSeats.eventId, eventId), VALID, who))
      .orderBy(asc(orderSeats.seat))
      .limit(40);
    return rows.map(({ id, email, ...t }) => ({
      id,
      email,
      shown: {
        ref: refOf(id),
        place: placeLabel(t.seat).text,
        category: t.category,
        usedAt: t.usedAt,
      },
    }));
  }

  private async lead(token: string, device?: string) {
    const gate = await this.open(token, device);
    if (!gate.lead)
      throw new ForbiddenException('Ce geste est réservé à un responsable.');
    return gate;
  }

  private async find(token: string) {
    const [row] = await this.db
      .select({
        id: gates.id,
        name: gates.name,
        pin: gates.pin,
        deviceHash: gates.deviceHash,
        lead: gates.lead,
        partnerId: gates.partnerId,
        status: events.status,
        secured: events.secured,
        revealHours: events.revealHours,
        event: {
          id: events.id,
          title: events.title,
          startsAt: events.startsAt,
          doorsAt: events.doorsAt,
          venue: placeName,
          commune: placeCommune,
        },
      })
      .from(gates)
      .innerJoin(events, eq(events.id, gates.eventId))
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(and(eq(gates.token, token), isNull(gates.revokedAt)));
    if (!row)
      throw new NotFoundException(
        'Cet accès n’est plus valable. Demandez un nouveau lien à l’organisateur.',
      );
    if (row.status === 'cancelled')
      throw new NotFoundException(
        'Cet événement est annulé. Ne laissez entrer personne avec ces billets.',
      );
    return row;
  }

  private async open(token: string, device?: string) {
    const { pin, deviceHash, partnerId } = await this.find(token);
    if (partnerId) throw new NotFoundException('Cet accès n’est plus valable.');
    if (pin && !deviceHash)
      throw locked('code', 'Entrez le code personnel de cet accès.');
    if (pin && print(device ?? '') !== deviceHash)
      throw locked('ailleurs', ELSEWHERE);
    return this.enter(token);
  }

  private async enter(token: string) {
    const { id, name, lead, event, ...rest } = await this.find(token);
    const { secured } = await protectionOf(this.db, {
      secured: rest.secured,
      revealHours: rest.revealHours,
      doorsAt: event.doorsAt,
    });
    // En dehors de ces heures, on peut s'entraîner sans rien enregistrer.
    return { id, name, lead, event, secured, ...opening(event) };
  }

  private async scan(gate: Gate, scan: ScanDto): Promise<ScanResult> {
    const result = await this.judge(gate, scan);
    const time = new Date(scan.at);
    if (
      REFUSED.has(result.status) &&
      time >= gate.opensAt &&
      time < gate.closesAt
    )
      await this.db
        .insert(refusals)
        .values({ id: scan.id, gateId: gate.id, reason: result.status })
        .onConflictDoNothing();
    return result;
  }

  private async judge(
    gate: Gate,
    { id, code, at }: ScanDto,
  ): Promise<ScanResult> {
    const seal = readSeal(code);
    const [ticket] = await this.db
      .select({
        id: orderSeats.id,
        seat: orderSeats.seat,
        category: orderSeats.category,
        eventId: orderSeats.eventId,
        event: events.title,
        paper: PAPER,
        key: sql<
          string | null
        >`case when ${orderSeats.passId} is null then ${orders.deviceKey} else ${passes.deviceKey} end`,
      })
      .from(orderSeats)
      .innerJoin(orders, eq(orders.id, orderSeats.orderId))
      .innerJoin(events, eq(events.id, orderSeats.eventId))
      .leftJoin(passes, eq(passes.id, orderSeats.passId))
      .where(
        and(
          seal
            ? between(orderSeats.id, ...rangeOf(seal.ref))
            : eq(orderSeats.code, code),
          VALID,
        ),
      );
    if (!ticket) return { id, status: 'unknown' };
    if (ticket.eventId !== gate.event.id)
      return { id, status: 'other', event: ticket.event };
    const found = {
      id,
      place: placeLabel(ticket.seat).text,
      category: ticket.category,
    };
    const time = new Date(at);
    if (seal) {
      const said = entryMessage(seal.ref, seal.step);
      if (!signedBy(ticket.key, said, seal.signature))
        return { ...found, status: 'moved' };
      if (!isFresh(seal.step, time)) return { ...found, status: 'stale' };
    } else if (gate.secured && !ticket.paper)
      return { ...found, status: 'copy' };

    const first = await this.entry(ticket.id);
    const used = (e: typeof first): ScanResult => ({
      ...found,
      status: 'used',
      usedAt: e?.at,
      gate: e?.gate,
      // De quoi annuler cette entrée, pour un responsable.
      ...(gate.lead && e ? { entry: e.id } : {}),
    });
    // Un scan fait pendant l'ouverture compte, même si le réseau ne revient qu'après.
    const live = gate.isOpen || (time >= gate.opensAt && time < gate.closesAt);
    if (!live || gate.opensAt > new Date())
      return first ? used(first) : { ...found, status: 'essai' };
    const row = {
      id,
      seatId: ticket.id,
      gateId: gate.id,
      scannedAt: time > new Date() ? new Date() : time,
    };
    const [entered] = await this.db
      .insert(checkins)
      .values({ ...row, accepted: true })
      // La base n'accepte qu'une entrée par billet, même si deux agents scannent au même instant.
      .onConflictDoNothing()
      .returning({ id: checkins.id });
    if (entered) return { ...found, status: 'ok' };
    const now = await this.entry(ticket.id);
    // Même scan renvoyé, ou entrée annulée depuis : la réponse d'origine tient toujours.
    if (!now || now.id === id) return { ...found, status: 'ok' };
    await this.db
      .insert(checkins)
      .values({ ...row, accepted: false })
      .onConflictDoNothing();
    return used(now);
  }

  private async entry(seatId: string) {
    const [row] = await this.db
      .select({
        id: checkins.id,
        at: checkins.scannedAt,
        gate: gates.name,
      })
      .from(checkins)
      .innerJoin(gates, eq(gates.id, checkins.gateId))
      .where(and(eq(checkins.seatId, seatId), sql`${checkins.accepted}`));
    return row;
  }
}
