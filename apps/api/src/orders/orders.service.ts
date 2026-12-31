import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, gt, inArray, like, lt, or, sql } from 'drizzle-orm';
import { randomBytes, randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import { saleOf } from '../events/sale.js';
import { DB, type Database, type Tx } from '../db/db.module.js';
import {
  events,
  orders,
  orderSeats,
  payments,
  resales,
  settings,
  ticketTypes,
  trackLinks,
} from '../db/schema.js';
import type { CreateOrderDto } from './orders.dto.js';
import { blocksOf, entranceOf, onSale, papierOf } from '../halls/plan.js';
import { commissionOf, ratesOf } from './commission.js';
import {
  deviceOf,
  emailOf,
  holderOf,
  seatsOf,
  senderOf,
} from '../passes/holder.js';
import { masked } from '../passes/masked.js';
import { protectionOf } from '../passes/protection.js';
import { keyName, refOf } from '../passes/seal.js';
import { planView } from '../instalments/plans.js';
import {
  insure,
  insuranceView,
  insuredStates,
} from '../insurance/insurance.js';
import {
  applyPromo,
  hasPromos,
  promoCode,
  promoHolds,
} from '../sell/promos.js';

import {
  boughtSeat,
  completeResale,
  allOnOffer,
  onOffer,
  resaleStates,
} from '../resale/resales.js';

const HOLD_MS = 10 * 60_000;
/** Ce qui revient au client : tout le paiement, ou la part prévue par les règles des versements. */
export const backXof =
  sql<number>`coalesce(${payments.refundXof}, ${payments.amountXof})`.mapWith(
    Number,
  );
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

/** Sans les caractères qu'on confond à la lecture (0/O, 1/I). 24 × 5 bits = 120 bits. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const ticketCode = () =>
  '8T' + Array.from({ length: 24 }, () => ALPHABET[randomInt(32)]).join('');

/** Dessin du QR code sous forme de tracé SVG : 25 × 25 modules pour un billet. */
export const qrPath = (code: string) => {
  const { data, size } = QRCode.create(code, {
    errorCorrectionLevel: 'M',
  }).modules;
  let path = '';
  for (let i = 0; i < data.length; i++)
    if (data[i]) path += `M${i % size} ${Math.floor(i / size)}h1v1h-1Z`;
  return path;
};
export const qrSize = (code: string) =>
  QRCode.create(code, { errorCorrectionLevel: 'M' }).modules.size;

@Injectable()
export class OrdersService {
  /** Frais de commande, offerts quand les places sont gratuites. */
  readonly feeXof: number;

  constructor(
    @Inject(DB) private readonly db: Database,
    config: ConfigService,
  ) {
    this.feeXof = Number(config.get('ORDER_FEE_XOF') ?? 500);
    if (!Number.isInteger(this.feeXof) || this.feeXof < 0)
      throw new Error('ORDER_FEE_XOF doit être un nombre entier de francs.');
  }

  /** Places vendues ou retenues. Celles qui ne sont pas en vente se lisent sur le plan. */
  async taken(slug: string) {
    const event = await this.event(this.db, slug);
    const rows = await this.db
      .select({ seat: orderSeats.seat })
      .from(orderSeats)
      .innerJoin(orders, eq(orders.id, orderSeats.orderId))
      .where(
        and(
          eq(orderSeats.eventId, event.id),
          eq(orderSeats.active, true),
          or(eq(orders.status, 'paid'), gt(orders.expiresAt, new Date())),
        ),
      );
    if (event.plan.placement !== 'libre')
      // Les places des billets papier s'affichent prises : elles se vendent ailleurs.
      return {
        taken: [
          ...new Set([
            ...rows.map((r) => r.seat),
            ...papierOf(event.plan, event.paper),
          ]),
        ],
      };
    // Places non numérotées : seul le nombre restant dans chaque zone compte.
    const left = Object.fromEntries(
      blocksOf(event.plan).map((b) => [b.id, b.capacity!]),
    );
    for (const r of rows) left[r.seat.split('/')[0]]--;
    return { taken: [], left };
  }

  /** Retient les places dix minutes. Tout ou rien. */
  async create(dto: CreateOrderDto) {
    const token = randomBytes(24).toString('base64url');
    await this.releaseExpired();
    await this.db.transaction(async (tx) => {
      // Le verrou empêche de retirer l'événement du site pendant qu'on y vend des places.
      const event = await this.event(tx, dto.event, true);
      const paying = !!dto.replaces && (await this.cancel(tx, dto.replaces));
      const open = onSale(event.plan, event.zones, event.paper);
      const wanted = await this.placeStanding(tx, event.id, dto.seats, open);
      const seats = wanted.map((seat) => {
        const type = event.types[open.get(seat) ?? -1];
        if (!type) throw taken();
        return { seat, category: type.name, priceXof: type.priceXof };
      });
      const subtotal = seats.reduce((n, s) => n + s.priceXof, 0);
      const feeXof = subtotal ? this.feeXof : 0;
      // Le taux du moment est figé sur la commande : le changer plus tard ne touche pas aux ventes passées.
      // Le plus précis l'emporte : l'événement, sinon l'organisateur, sinon le taux par défaut.
      const commissionBp =
        event.commissionBp ??
        (await ratesOf(tx, [event.organizationId]))(event.organizationId).bp;
      const [source] = dto.from
        ? await tx
            .select({ id: trackLinks.id })
            .from(trackLinks)
            .where(
              and(
                eq(trackLinks.code, dto.from),
                eq(trackLinks.eventId, event.id),
              ),
            )
        : [];
      const [order] = await tx
        .insert(orders)
        .values({
          token,
          eventId: event.id,
          feeXof,
          commissionBp,
          sourceId: source?.id,
          commissionXof: commissionOf(subtotal, commissionBp),
          totalXof: subtotal + feeXof,
          expiresAt: new Date(Date.now() + HOLD_MS),
        })
        .returning();
      const held = await tx
        .insert(orderSeats)
        .values(
          seats
            // Toujours dans le même ordre : deux acheteurs ne peuvent pas se bloquer l'un l'autre.
            .sort((a, b) => (a.seat < b.seat ? -1 : 1))
            .map((s) => ({
              ...s,
              orderId: order.id,
              eventId: event.id,
              code: ticketCode(),
            })),
        )
        .onConflictDoNothing()
        .returning({ id: orderSeats.id });
      if (held.length !== seats.length)
        throw paying
          ? new ConflictException(
              'Un paiement est déjà en cours pour vos places. Terminez-le, ou attendez la fin de la réservation.',
            )
          : taken();
    });
    return this.view(token);
  }

  /** Billets en revente qu'on peut prendre maintenant. */
  async resales(slug: string) {
    return onOffer(this.db, (await this.event(this.db, slug)).row);
  }

  /** Tous les billets en revente du site, chacun avec son événement. */
  allResales() {
    return allOnOffer(this.db);
  }

  /** Retient un billet en revente, dix minutes comme les autres. */
  async createResale(slug: string, id: string, replaces?: string) {
    const token = randomBytes(24).toString('base64url');
    await this.releaseExpired();
    await this.db.transaction(async (tx) => {
      const event = await this.event(tx, slug, true);
      if (replaces) await this.cancel(tx, replaces);
      // Le vendeur ne peut pas le retirer pendant qu'on le retient.
      await tx
        .select({ id: resales.id })
        .from(resales)
        .where(eq(resales.id, id))
        .for('update');
      const offer = (await onOffer(tx, event.row)).find((r) => r.id === id);
      const [order] = offer
        ? await tx
            .insert(orders)
            .values({
              token,
              eventId: event.id,
              resaleId: id,
              // Le prix de départ, plus les frais de revente : rien d'autre à payer.
              feeXof: offer.feeXof,
              totalXof: offer.totalXof,
              expiresAt: new Date(Date.now() + HOLD_MS),
            })
            // Un autre acheteur l'a pris au même instant.
            .onConflictDoNothing()
            .returning()
        : [];
      if (!order)
        throw new ConflictException(
          'Ce billet vient d’être pris. Regardez s’il y en a un autre en revente.',
        );
    });
    return this.view(token);
  }

  /**
   * Debout, une place en vaut une autre : si le numéro demandé vient de partir,
   * on en donne un autre de la même zone.
   */
  private async placeStanding(
    tx: Tx,
    eventId: string,
    wanted: string[],
    open: Map<string, number>,
  ) {
    const result = [...wanted];
    const areas = new Set(
      wanted.filter((s) => s.includes('/')).map((s) => s.split('/')[0]),
    );
    for (const area of [...areas].sort()) {
      // Une attribution à la fois par zone.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`${eventId}/${area}`}, 0))`,
      );
      const rows = await tx
        .select({ seat: orderSeats.seat })
        .from(orderSeats)
        .where(
          and(
            eq(orderSeats.eventId, eventId),
            eq(orderSeats.active, true),
            like(orderSeats.seat, `${area}/%`),
          ),
        );
      const busy = new Set(rows.map((r) => r.seat));
      const free = [...open.keys()].filter(
        (s) => s.startsWith(`${area}/`) && !busy.has(s) && !wanted.includes(s),
      );
      result.forEach((seat, i) => {
        if (seat.startsWith(`${area}/`) && busy.has(seat))
          result[i] = free.shift() ?? seat;
      });
    }
    return result;
  }

  /** Applique un code promo à une commande en cours, ou le retire. */
  async promo(token: string, code: string) {
    await applyPromo(this.db, token, code, this.feeXof);
    return this.view(token);
  }

  /** Le client assure ses billets, ou change d'avis. */
  async insure(token: string, on: boolean) {
    await insure(this.db, token, on);
    return this.view(token);
  }

  /** Ce que voit l'acheteur. Les QR codes n'existent qu'une fois la commande payée. */
  async view(token: string) {
    const holder = await holderOf(this.db, token);
    const { order, pass } = holder;
    const [event] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, order.eventId));
    // Achat d'un billet en revente : sa propre commande, tant qu'il n'est pas payé et après.
    const [resold] = pass?.resaleId
      ? await this.db.select().from(orders).where(eq(orders.token, token))
      : order.resaleId
        ? [order]
        : [];
    const [seats, protection, receivedFrom] = await Promise.all([
      order.resaleId
        ? boughtSeat(this.db, order.resaleId).then(({ seat }) => [
            { seat, sent: null },
          ])
        : seatsOf(this.db, holder),
      protectionOf(this.db, event),
      senderOf(this.db, holder),
    ]);
    const paid = order.status === 'paid';
    const email = emailOf(holder);
    const [selling, insured] = await Promise.all([
      resaleStates(this.db, holder, seats, event),
      insuredStates(this.db, holder, seats, event),
    ]);
    const left = Math.max(
      0,
      Math.ceil((order.expiresAt.getTime() - Date.now()) / 1000),
    );
    // Argent reçu mais places parties : l'acheteur doit le savoir.
    // Un billet reçu d'un ami n'a rien coûté à son porteur.
    const refunds =
      paid || (pass && !resold)
        ? []
        : await this.db
            .select({
              status: payments.status,
              at: payments.refundedAt,
              amountXof: backXof,
            })
            .from(payments)
            .where(
              and(
                eq(payments.orderId, (resold ?? order).id),
                inArray(payments.status, ['refund_due', 'refunded']),
              ),
            );
    const { offer, plan } =
      pass || resold
        ? { offer: null, plan: null }
        : await planView(this.db, order, event);
    return {
      token,
      event: event.slug,
      /** Paiement en plusieurs fois : conditions proposées avant de payer, puis où il en est. */
      offer,
      plan,
      status:
        order.status === 'plan'
          ? 'plan'
          : refunds.length
            ? 'refund'
            : order.status === 'pending' && !left
              ? 'expired'
              : order.status,
      /** Événement annulé : pourquoi. */
      cancelled: event.status === 'cancelled' ? event.cancelReason : null,
      /** Argent à rendre à l'acheteur, et si c'est fait. */
      refund: refunds.length
        ? {
            amountXof: refunds.reduce((n, r) => n + r.amountXof, 0),
            done: refunds.every((r) => r.status === 'refunded'),
            at: refunds.at(-1)!.at,
          }
        : null,
      expiresIn: left,
      /** Billet acheté en revente : `feeXof` porte les frais de revente. */
      resale: !!resold,
      feeXof: resold ? resold.feeXof : pass ? 0 : order.feeXof,
      totalXof: resold
        ? resold.totalXof
        : pass
          ? seats[0].seat.priceXof
          : order.totalXof,
      ...(pass || resold
        ? {}
        : {
            /** Code promo appliqué, et ce qu'il retire. */
            promo: await promoCode(this.db, order),
            discountXof: seats.reduce((n, s) => n + s.seat.discountXof, 0),
            /** L'événement a des codes : la page montre où en écrire un. */
            promos:
              order.status === 'pending' &&
              (await hasPromos(this.db, order.eventId)),
            /** Assurance proposée, ou choisie ; vide, elle n'existe pas pour ces places. */
            insurance:
              order.status === 'pending' || order.insuranceXof
                ? await insuranceView(this.db, order, event)
                : null,
          }),
      emailRequired:
        !!resold ||
        // La réponse de l'assurance arrive par e-mail.
        (!pass && order.insuranceXof > 0) ||
        protection.secured ||
        (event.emailRequired ?? (await this.emailRequired())),
      /** Billets renforcés : pas de QR code ici, le téléphone porteur le fabrique. */
      secured: protection.secured,
      ...(paid && protection.secured
        ? {
            now: new Date(),
            revealAt: protection.revealAt,
            device: keyName(deviceOf(holder)),
            received: !!pass && !resold,
          }
        : {}),
      /** Billet reçu : de qui, masqué. */
      receivedFrom,
      /** Où les billets sont envoyés, masqué : ce lien peut être partagé. */
      sentTo: paid && email ? masked(email) : null,
      seats: seats.map(({ seat: s, sent }) => ({
        id: s.seat,
        category: s.category,
        priceXof: s.priceXof,
        ...(s.discountXof && !pass && !resold
          ? { fullXof: s.priceXof + s.discountXof }
          : {}),
        entrance: entranceOf(event, s.seat, s.category),
        ...(!paid
          ? {}
          : sent
            ? { ref: refOf(s.id), sent }
            : protection.secured
              ? { ref: refOf(s.id) }
              : { code: s.code, qr: qrPath(s.code) }),
        ...(selling.has(s.id) ? { resale: selling.get(s.id) } : {}),
        ...(insured.has(s.id) ? { insurance: insured.get(s.id) } : {}),
      })),
    };
  }

  /** Réglage général : l'e-mail est exigé, sauf choix contraire du super admin. */
  async emailRequired() {
    const [row] = await this.db
      .select()
      .from(settings)
      .where(eq(settings.key, 'email_required'));
    return row?.enabled ?? true;
  }

  async setEmailRequired(enabled: boolean) {
    await this.db
      .insert(settings)
      .values({ key: 'email_required', enabled })
      .onConflictDoUpdate({ target: settings.key, set: { enabled } });
  }

  /** Sans e-mail alors qu'il est exigé, l'achat s'arrête avant tout paiement. */
  async checkEmail(
    { eventId, resaleId, insuranceXof }: typeof orders.$inferSelect,
    email: string | null | undefined,
  ) {
    if (email) return;
    const [event] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, eventId));
    // Sans e-mail, un billet renforcé ne pourrait pas changer de téléphone.
    if (
      // Le billet revendu porte l'adresse de son nouveau propriétaire.
      resaleId ||
      // La réponse de l'assurance arrive par e-mail.
      insuranceXof ||
      (await protectionOf(this.db, event)).secured ||
      (event.emailRequired ?? (await this.emailRequired()))
    )
      throw new BadRequestException(
        'Entrez votre adresse e-mail : vos billets y seront envoyés.',
      );
  }

  async byToken(token: string) {
    const [order] = await this.db
      .select()
      .from(orders)
      .where(eq(orders.token, token));
    if (!order) throw new NotFoundException('Commande introuvable.');
    return order;
  }

  /** Au départ vers la page de paiement : un quart d'heure pour payer, sans prolonger à l'infini. */
  async startPayment(
    orderId: string,
    { phone, email }: { phone?: string; email?: string },
  ) {
    const [order] = await this.db
      .update(orders)
      .set({
        ...(phone ? { phone } : {}),
        ...(email ? { email } : {}),
        expiresAt: sql`greatest(${orders.expiresAt}, least(${minutes(15)}::timestamptz, ${orders.createdAt} + interval '30 minutes'))`,
      })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.status, 'pending'),
          gt(orders.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!order)
      throw new ConflictException(
        'Le temps est écoulé. Choisissez à nouveau vos places.',
      );
    return order;
  }

  /**
   * Attribue les places à une commande payée. Si le paiement arrive après la fin
   * de la réservation, on reprend les places seulement si elles sont encore libres.
   */
  async markPaid(tx: Tx, orderId: string): Promise<boolean> {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for('update');
    if (order.status === 'paid') return false;
    if (order.resaleId) return completeResale(tx, order);
    if (!(await this.reclaim(tx, order))) return false;
    await tx
      .update(orders)
      .set({ status: 'paid', paidAt: new Date() })
      .where(eq(orders.id, orderId));
    return true;
  }

  /** Reprend les places d'une commande dont la réservation a expiré, si elles sont encore libres. */
  async reclaim(tx: Tx, order: typeof orders.$inferSelect): Promise<boolean> {
    const orderId = order.id;
    // Payé trop tard, alors que d'autres ont pris les dernières places à ce tarif.
    if (!(await promoHolds(tx, order))) return false;
    if (order.status !== 'pending') {
      // Libère d'abord les réservations périmées qui tiendraient encore ces places.
      await this.releaseExpired(tx);
      // Entre-temps, une de ces places a pu être gardée pour un billet papier.
      const [event] = await tx
        .select()
        .from(events)
        .where(eq(events.id, order.eventId))
        .for('share');
      if (event.status === 'cancelled') return false;
      const paper = new Set(papierOf(event.plan, event.paper));
      const seats = await tx
        .select({ seat: orderSeats.seat })
        .from(orderSeats)
        .where(eq(orderSeats.orderId, orderId));
      if (seats.some((s) => paper.has(s.seat))) return false;
      try {
        await tx.transaction((sub) =>
          sub
            .update(orderSeats)
            .set({ active: true })
            .where(eq(orderSeats.orderId, orderId)),
        );
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        return false;
      }
    }
    return true;
  }

  async releaseExpired(db: Database | Tx = this.db) {
    await db.transaction(async (tx) => {
      const gone = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(
          and(eq(orders.status, 'pending'), lt(orders.expiresAt, new Date())),
        )
        .orderBy(asc(orders.id))
        // Une commande en cours de validation est verrouillée : on ne l'attend pas.
        .for('update', { skipLocked: true });
      await this.close(
        tx,
        gone.map((o) => o.id),
        'expired',
      );
    });
  }

  /** Libère les places d'une commande abandonnée, sauf si un paiement est déjà parti (renvoie vrai). */
  private async cancel(tx: Tx, token: string) {
    const [order] = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.token, token), eq(orders.status, 'pending')))
      .for('update');
    if (!order) return false;
    const [started] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(eq(payments.orderId, order.id), eq(payments.status, 'pending')),
      )
      .limit(1);
    if (!started) await this.close(tx, [order.id], 'cancelled');
    return !!started;
  }

  private async close(tx: Tx, ids: string[], status: 'expired' | 'cancelled') {
    if (!ids.length) return;
    await tx.update(orders).set({ status }).where(inArray(orders.id, ids));
    await tx
      .update(orderSeats)
      .set({ active: false })
      .where(inArray(orderSeats.orderId, ids));
  }

  private async event(db: Database | Tx, slug: string, lock = false) {
    const query = db
      .select()
      .from(events)
      .where(
        and(
          eq(events.slug, slug),
          inArray(events.status, ['published', 'cancelled']),
        ),
      );
    const [event] = await (lock ? query.for('share') : query);
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (lock && event.status === 'cancelled')
      throw new BadRequestException('Cet événement est annulé.');
    if (lock && event.startsAt <= new Date())
      throw new BadRequestException(
        'La vente est terminée pour cet événement.',
      );
    if (lock && !saleOf(event).salesOpen)
      throw new BadRequestException(
        'La vente n’est pas ouverte pour cet événement.',
      );
    const types = await db
      .select()
      .from(ticketTypes)
      .where(eq(ticketTypes.eventId, event.id))
      .orderBy(asc(ticketTypes.position));
    return {
      id: event.id,
      row: event,
      types,
      plan: event.plan,
      zones: event.zones,
      paper: event.paper,
      organizationId: event.organizationId,
      commissionBp: event.commissionBp,
    };
  }
}

const taken = () =>
  new ConflictException(
    'Une de ces places vient d’être prise. Choisissez-en une autre.',
  );

/** Violation d'unicité PostgreSQL, éventuellement enveloppée par Drizzle. */
export const isDuplicate = (error: unknown): boolean => {
  const e = error as { code?: string; cause?: unknown } | null;
  return !!e && (e.code === '23505' || (!!e.cause && isDuplicate(e.cause)));
};
