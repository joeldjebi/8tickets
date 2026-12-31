import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import {
  checkins,
  events,
  guestPasses,
  orders,
  orderSeats,
  passes,
  payments,
  policies,
  resales,
} from '../db/schema.js';
import { saleOf } from '../events/sale.js';
import { entranceOf, placeLabel } from '../halls/plan.js';
import { cancelClaims, claimOn } from '../insurance/insurance.js';
import { stockOf } from '../instalments/plans.js';
import { ticketCode } from '../orders/orders.service.js';
import type { Holder, seatsOf } from '../passes/holder.js';
import { refOf } from '../passes/seal.js';
import {
  amountsOf,
  closingOf,
  resaleRules,
  type ResaleRules,
} from './resale.rules.js';

export type Resale = typeof resales.$inferSelect;
type Event = typeof events.$inferSelect;
type Order = typeof orders.$inferSelect;
type Seat = typeof orderSeats.$inferSelect;

/** La revente est ouverte pour cet événement, en ce moment. */
export const isOpen = (rules: ResaleRules, event: Event) =>
  rules.on &&
  event.resale &&
  event.status === 'published' &&
  closingOf(rules, event.startsAt) > new Date();

/** Les billets en revente que quelqu'un est en train de payer. */
export async function beingBought(db: Database | Tx, ids: string[]) {
  const rows = ids.length
    ? await db
        .select({ id: orders.resaleId })
        .from(orders)
        .where(
          and(
            inArray(orders.resaleId, ids),
            eq(orders.status, 'pending'),
            gt(orders.expiresAt, new Date()),
          ),
        )
    : [];
  return new Set(rows.map((r) => r.id));
}
export async function usedSeats(db: Database | Tx, ids: string[]) {
  const rows = ids.length
    ? await db
        .select({ id: checkins.seatId })
        .from(checkins)
        .where(and(inArray(checkins.seatId, ids), eq(checkins.accepted, true)))
    : [];
  return new Set(rows.map((r) => r.id));
}

/** Cette commande peut-elle être revendue ? Ni invitation, ni offre « 1 acheté, 1 offert ». */
async function resellable(db: Database | Tx, order: Order, seats: Seat[]) {
  if (order.status !== 'paid') return false;
  // Revendre la place payée en gardant l'offerte reviendrait à entrer gratuitement.
  if (seats.some((s) => !s.priceXof && s.discountXof)) return false;
  return !(await db.$count(guestPasses, eq(guestPasses.orderId, order.id)));
}

// ---------- Ce que voit le vendeur ----------
export interface ResaleState {
  state: 'possible' | 'requested' | 'listed' | 'buying' | 'sold';
  ref: string;
  /** Prix payé, frais de l'opérateur, et ce que le vendeur récupère. */
  priceXof: number;
  feeXof: number;
  backXof: number;
  /** Ce que paiera le nouvel acheteur. */
  totalXof: number;
  /** Fin des reventes. */
  closesAt: Date;
  /** Date du dernier changement. */
  at: Date | null;
  /** Une demande d'avant a été refusée, ou s'est arrêtée : pourquoi. */
  reason: string | null;
  /** Vendu : l'argent est-il déjà rendu ? */
  refundedAt: Date | null;
  /** Le super admin doit d'abord donner son accord. */
  manual: boolean;
}

/** Pour chaque place de l'acheteur : revente possible, en cours ou faite. */
export async function resaleStates(
  db: Database | Tx,
  { order, pass }: Holder,
  seats: Awaited<ReturnType<typeof seatsOf>>,
  event: Event,
) {
  const states = new Map<string, ResaleState>();
  // Seul celui qui a payé peut revendre.
  if (pass || !order.paidAt) return states;
  const [rules, list] = await Promise.all([
    resaleRules(db),
    db
      .select()
      .from(resales)
      // Une remise en vente par l'assurance ne regarde plus l'ancien acheteur.
      .where(and(eq(resales.orderId, order.id), isNull(resales.claimId)))
      .orderBy(desc(resales.createdAt)),
  ]);
  const open = isOpen(rules, event);
  if (!open && !list.length) return states;
  const all = seats.map((s) => s.seat);
  const [allowed, used, busy] = await Promise.all([
    open && resellable(db, order, all),
    usedSeats(
      db,
      all.map((s) => s.id),
    ),
    beingBought(
      db,
      list.map((r) => r.id),
    ),
  ]);
  for (const { seat, sent } of seats) {
    const last = list.find((r) => r.seatId === seat.id);
    const base = {
      ref: refOf(seat.id),
      closesAt: closingOf(rules, event.startsAt),
      manual: rules.manual,
    };
    const shown = (r: Resale, state: ResaleState['state']) =>
      states.set(seat.id, {
        ...base,
        state,
        priceXof: r.priceXof,
        feeXof: r.feeXof,
        backXof: r.backXof,
        totalXof: r.priceXof + r.markupXof,
        at: r.changedAt,
        reason: null,
        refundedAt: r.refundedAt,
      });
    if (last?.status === 'sold') shown(last, 'sold');
    else if (event.status !== 'published' || used.has(seat.id)) continue;
    else if (last?.status === 'requested') shown(last, 'requested');
    else if (last?.status === 'listed')
      shown(last, busy.has(last.id) ? 'buying' : 'listed');
    else if (allowed && !sent && seat.priceXof > 0) {
      const { priceXof, markupXof, feeXof, backXof } = amountsOf(
        rules,
        seat.priceXof,
      );
      states.set(seat.id, {
        ...base,
        state: 'possible',
        priceXof,
        feeXof,
        backXof,
        totalXof: priceXof + markupXof,
        at: null,
        reason:
          last && last.status !== 'withdrawn' ? (last.reason ?? null) : null,
        refundedAt: null,
      });
    }
  }
  return states;
}

/** Le vendeur demande la revente. Les sommes sont figées ici. */
export async function askResale(
  tx: Tx,
  order: Order,
  seat: Seat,
  event: Event,
) {
  const rules = await resaleRules(tx);
  if (!isOpen(rules, event))
    throw new BadRequestException(
      'La revente n’est pas ouverte pour cet événement.',
    );
  const seats = await tx
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.orderId, order.id));
  if (!seat.priceXof || !(await resellable(tx, order, seats)))
    throw new BadRequestException('Ce billet ne peut pas être revendu.');
  if (await claimOn(tx, seat.id))
    throw new ConflictException(
      'Vous avez demandé le remboursement de ce billet. Annulez cette demande pour le revendre.',
    );
  const past = await tx.$count(resales, eq(resales.seatId, seat.id));
  if (past >= MAX_TRIES)
    throw new BadRequestException(
      'Ce billet a déjà été proposé trop de fois à la revente.',
    );
  const [resale] = await tx
    .insert(resales)
    .values({
      eventId: event.id,
      seatId: seat.id,
      orderId: order.id,
      status: rules.manual ? 'requested' : 'listed',
      ...amountsOf(rules, seat.priceXof),
    })
    .onConflictDoNothing()
    .returning();
  if (!resale) throw new ConflictException('Ce billet est déjà en revente.');
  return resale;
}
/** Un billet remis en vente sans fin ferait surtout travailler l'équipe pour rien. */
export const MAX_TRIES = 6;

/** Une revente en cours, sous verrou, que personne n'est en train de payer. */
export async function lockIdle(tx: Tx, id: string) {
  const [resale] = await tx
    .select()
    .from(resales)
    .where(
      and(eq(resales.id, id), inArray(resales.status, ['requested', 'listed'])),
    )
    .for('update');
  if (!resale) throw new ConflictException('Cette revente est déjà terminée.');
  if ((await beingBought(tx, [id])).size)
    throw new ConflictException(
      'Quelqu’un est en train d’acheter ce billet. Réessayez dans quelques minutes.',
    );
  return resale;
}
export const activeOn = (db: Database | Tx, seatId: string) =>
  db.$count(
    resales,
    and(
      eq(resales.seatId, seatId),
      inArray(resales.status, ['requested', 'listed']),
    ),
  );

// ---------- Ce que voit l'acheteur ----------
/** Les billets en revente qu'on peut prendre maintenant, les moins chers d'abord. */
export async function onOffer(db: Database | Tx, event: Event) {
  const rules = await resaleRules(db);
  // Les billets de l'assurance, validés un par un par le super admin, ne dépendent pas
  // de l'interrupteur de la revente entre clients.
  const between = isOpen(rules, event);
  if (
    event.status !== 'published' ||
    closingOf(rules, event.startsAt) <= new Date() ||
    !saleOf(event).salesOpen
  )
    return [];
  const rows = await db
    .select({ resale: resales, seat: orderSeats })
    .from(resales)
    .innerJoin(orderSeats, eq(orderSeats.id, resales.seatId))
    .where(
      and(
        eq(resales.eventId, event.id),
        eq(resales.status, 'listed'),
        eq(orderSeats.active, true),
        between ? undefined : isNotNull(resales.claimId),
      ),
    )
    .orderBy(
      sql`${resales.priceXof} + ${resales.markupXof}`,
      resales.createdAt,
    );
  if (!rows.length) return [];
  const [stock, busy, used] = await Promise.all([
    stockOf(db, event),
    beingBought(
      db,
      rows.map((r) => r.resale.id),
    ),
    usedSeats(
      db,
      rows.map((r) => r.seat.id),
    ),
  ]);
  const full = (category: string) =>
    (stock.find((s) => s.category === category)?.left ?? 0) <= 0;
  return rows
    .filter(
      ({ resale, seat }) =>
        !busy.has(resale.id) &&
        !used.has(seat.id) &&
        ((!rules.soldOutOnly && !resale.claimId) || full(seat.category)),
    )
    .map(({ resale: r, seat: s }) => ({
      id: r.id,
      seat: s.seat,
      place: placeLabel(s.seat).text,
      category: s.category,
      entrance: entranceOf(event, s.seat, s.category),
      priceXof: r.priceXof,
      feeXof: r.markupXof,
      totalXof: r.priceXof + r.markupXof,
    }));
}

/** Pareil pour tous les événements à venir, les moins chers d'abord. */
export async function allOnOffer(db: Database | Tx) {
  const list = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.status, 'published'),
        gt(events.startsAt, new Date()),
        inArray(
          events.id,
          db
            .select({ id: resales.eventId })
            .from(resales)
            .where(eq(resales.status, 'listed')),
        ),
      ),
    )
    .orderBy(events.startsAt);
  const offers = await Promise.all(
    list.map(async (e) =>
      (await onOffer(db, e)).map((o) => ({ event: e.slug, ...o })),
    ),
  );
  return offers.flat().sort((a, b) => a.totalXof - b.totalXof);
}

/** La place achetée par cette commande de revente. */
export async function boughtSeat(db: Database | Tx, resaleId: string) {
  const [row] = await db
    .select({ resale: resales, seat: orderSeats })
    .from(resales)
    .innerJoin(orderSeats, eq(orderSeats.id, resales.seatId))
    .where(eq(resales.id, resaleId));
  if (!row) throw new NotFoundException('Commande introuvable.');
  return row;
}

/**
 * Paiement reçu : le billet change de main. L'ancien QR code ne vaut plus rien.
 * Faux si le billet n'est plus à prendre : l'argent sera rendu.
 */
export async function completeResale(tx: Tx, order: Order): Promise<boolean> {
  if (!order.email || !['pending', 'expired'].includes(order.status))
    return false;
  const [event] = await tx
    .select()
    .from(events)
    .where(eq(events.id, order.eventId))
    .for('share');
  if (event.status !== 'published' || event.startsAt <= new Date())
    return false;
  const [resale] = await tx
    .select()
    .from(resales)
    .where(and(eq(resales.id, order.resaleId!), eq(resales.status, 'listed')))
    .for('update');
  if (!resale) return false;
  // Payé trop tard, alors qu'un autre acheteur tient déjà ce billet.
  if (order.status === 'expired' && (await beingBought(tx, [resale.id])).size)
    return false;
  const [seat] = await tx
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.id, resale.seatId))
    .for('update');
  if (
    !seat.active ||
    seat.passId ||
    // Rendu à l'assurance : elle seule peut le revendre.
    !!seat.claimedAt !== !!resale.claimId ||
    (await usedSeats(tx, [seat.id])).size
  )
    return false;
  const now = new Date();
  // Le même lien que la commande : l'acheteur garde une seule adresse, avant et après.
  const [pass] = await tx
    .insert(passes)
    .values({
      token: order.token,
      seatId: seat.id,
      email: order.email,
      resaleId: resale.id,
    })
    .returning();
  await tx
    .update(orderSeats)
    .set({
      passId: pass.id,
      code: ticketCode(),
      holderAt: now,
      claimedAt: null,
    })
    .where(eq(orderSeats.id, seat.id));
  await tx
    .update(resales)
    .set({ status: 'sold', soldAt: now, changedAt: now, reason: null })
    .where(eq(resales.id, resale.id));
  await tx
    .update(orders)
    .set({ status: 'resale', paidAt: now })
    .where(eq(orders.id, order.id));
  return true;
}

/**
 * Événement annulé : les reventes en cours s'arrêtent. Un vendeur a déjà récupéré son
 * argent sur ses billets revendus : on ne lui rend que le reste.
 * À appeler avant de passer les paiements « à rembourser ».
 */
export async function cancelResales(tx: Tx, eventId: string) {
  await tx
    .update(resales)
    .set({
      status: 'closed',
      reason: 'L’événement est annulé.',
      changedAt: new Date(),
      // L'e-mail d'annulation le dit déjà.
      toldAs: 'closed',
    })
    .where(
      and(
        eq(resales.eventId, eventId),
        inArray(resales.status, ['requested', 'listed']),
      ),
    );
  // Pareil pour un billet que son assurance a déjà remboursé.
  const gone = [
    ...(await tx
      .select({
        orderId: resales.orderId,
        seatId: resales.seatId,
        priceXof: resales.priceXof,
      })
      .from(resales)
      .where(
        and(
          eq(resales.eventId, eventId),
          eq(resales.status, 'sold'),
          isNull(resales.claimId),
        ),
      )),
    ...(await cancelClaims(tx, eventId)),
  ];
  // L'assurance de ces billets a servi, ou couvert jusqu'à la revente : elle n'est pas rendue.
  const insured = gone.length
    ? await tx
        .select({ seatId: policies.seatId, xof: policies.premiumXof })
        .from(policies)
        .where(
          inArray(
            policies.seatId,
            gone.map((g) => g.seatId),
          ),
        )
    : [];
  const sold = gone.map((g) => ({
    orderId: g.orderId,
    xof: g.priceXof + (insured.find((p) => p.seatId === g.seatId)?.xof ?? 0),
  }));
  for (const id of new Set(sold.map((r) => r.orderId))) {
    const [order] = await tx.select().from(orders).where(eq(orders.id, id));
    const mine = sold.filter((r) => r.orderId === id);
    const seats = await tx.$count(orderSeats, eq(orderSeats.orderId, id));
    // Plus aucun billet à lui : rien à rendre, pas même les frais de commande.
    let less =
      mine.length >= seats
        ? order.totalXof
        : mine.reduce((n, r) => n + r.xof, 0);
    const paid = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.orderId, id),
          eq(payments.status, 'succeeded'),
          isNull(payments.refundXof),
        ),
      )
      .orderBy(desc(payments.amountXof));
    for (const p of paid) {
      if (!less) break;
      const cut = Math.min(less, p.amountXof);
      less -= cut;
      await tx
        .update(payments)
        .set({
          refundXof: p.amountXof - cut,
          ...(cut < p.amountXof ? { status: 'refund_due' as const } : {}),
        })
        .where(eq(payments.id, p.id));
    }
  }
}
