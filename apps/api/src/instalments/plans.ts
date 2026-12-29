import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import {
  events,
  instalmentPlans,
  orders,
  orderSeats,
  payments,
  ticketTypes,
} from '../db/schema.js';
import { onSale } from '../halls/plan.js';
import { pick } from '../sell/places.js';
import { promoHolds } from '../sell/promos.js';
import {
  backOf,
  type Cause,
  daysUntil,
  deadlineOf,
  firstOf,
  leastOf,
  levelOf,
  type Rules,
  rulesOf,
} from './rules.js';

export type Plan = typeof instalmentPlans.$inferSelect;
type Order = typeof orders.$inferSelect;
type Event = typeof events.$inferSelect;

/** Un paiement lancé juste avant la limite peut se confirmer un peu après. */
const GRACE_MS = 3_600_000;
export const closesAt = (deadline: Date) =>
  new Date(deadline.getTime() + GRACE_MS);

export async function planOf(db: Database | Tx, orderId: string) {
  const [plan] = await db
    .select()
    .from(instalmentPlans)
    .where(eq(instalmentPlans.orderId, orderId));
  return plan as Plan | undefined;
}
const eventOf = async (db: Database | Tx, id: string) =>
  (await db.select().from(events).where(eq(events.id, id)))[0];
const typesOf = (db: Database | Tx, eventId: string) =>
  db
    .select()
    .from(ticketTypes)
    .where(eq(ticketTypes.eventId, eventId))
    .orderBy(asc(ticketTypes.position));
const seatsOf = (db: Database | Tx, orderId: string) =>
  db
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.orderId, orderId))
    .orderBy(asc(orderSeats.seat));
export const countBy = (seats: { category: string }[]) => {
  const n = new Map<string, number>();
  for (const s of seats) n.set(s.category, (n.get(s.category) ?? 0) + 1);
  return n;
};

export interface Stock {
  category: string;
  room: number;
  /** Ni vendues, ni gardées, ni en cours d'achat. */
  left: number;
  /** Pareil, sans compter les achats en cours : à zéro, c'est vraiment fini. */
  sure: number;
  percent: number;
}

/** Places en ligne qui restent dans chaque catégorie. */
export async function stockOf(
  db: Database | Tx,
  event: Event,
): Promise<Stock[]> {
  const [types, rows] = await Promise.all([
    typesOf(db, event.id),
    db
      .select({
        seat: orderSeats.seat,
        status: orders.status,
        expiresAt: orders.expiresAt,
        mode: instalmentPlans.mode,
      })
      .from(orderSeats)
      .innerJoin(orders, eq(orders.id, orderSeats.orderId))
      .leftJoin(instalmentPlans, eq(instalmentPlans.orderId, orders.id))
      .where(
        and(eq(orderSeats.eventId, event.id), eq(orderSeats.active, true)),
      ),
  ]);
  const open = onSale(event.plan, event.zones, event.paper);
  const room = types.map(() => 0);
  for (const i of open.values()) if (i in room) room[i]++;
  const left = [...room],
    sure = [...room];
  for (const r of rows) {
    const i = open.get(r.seat);
    if (i === undefined || !(i in room)) continue;
    const buying = r.status === 'pending';
    if (buying && r.expiresAt <= new Date()) continue;
    left[i]--;
    // Un dernier versement en cours peut encore être abandonné, comme un achat.
    if (!buying && !(r.status === 'plan' && r.mode === 'free')) sure[i]--;
  }
  return types.map((t, i) => ({
    category: t.name,
    room: room[i],
    left: left[i],
    sure: sure[i],
    percent: room[i] ? (100 * Math.max(0, left[i])) / room[i] : 0,
  }));
}
/** Il reste de quoi servir ces places, sans compter les achats en cours. */
const enough = (stock: Stock[], seats: { category: string }[]) =>
  [...countBy(seats)].every(
    ([category, n]) =>
      (stock.find((s) => s.category === category)?.sure ?? 0) >= n,
  );
/** Palier d'alerte : celui de la catégorie la plus rare parmi celles du client. */
export const alertOf = (
  rules: Rules,
  stock: Stock[],
  seats: { category: string }[],
) => {
  const mine = countBy(seats);
  const own = stock.filter((s) => mine.has(s.category));
  const worst = own.reduce(
    (a, b) => (b.percent < a.percent ? b : a),
    own[0] ?? { category: '', percent: 0, left: 0, sure: 0, room: 0 },
  );
  return { ...worst, level: levelOf(rules, worst.percent) };
};
export const soldOut = (stock: Stock[], seats: { category: string }[]) =>
  !enough(stock, seats);

// ---------- Avant le premier versement ----------
/** Conditions proposées pour cette commande, ou rien si elle n'y a pas droit. */
export async function offerOf(db: Database | Tx, order: Order, event: Event) {
  if (order.status !== 'pending' || !order.totalXof) return null;
  if (event.status !== 'published') return null;
  const rules = await rulesOf(db, event);
  if (!rules.allowed) return null;
  const [types, seats] = await Promise.all([
    typesOf(db, event.id),
    seatsOf(db, order.id),
  ]);
  const modes = new Set(
    seats.map((s) => types.find((t) => t.name === s.category)?.instalments),
  );
  const [mode] = modes;
  if (modes.size !== 1 || !mode) return null;
  if (seats.some((s) => s.priceXof < rules.minPriceXof)) return null;
  const deadline = deadlineOf(rules, event.startsAt);
  if (daysUntil(deadline) < rules.minDays) return null;
  const firstXof = firstOf(rules, order.totalXof);
  if (rules.maxPayments < 2) return null;
  if (order.totalXof - firstXof < Math.max(1, rules.minPaymentXof)) return null;
  if (
    mode === 'reserved' &&
    !(await reservable(db, event, rules, order, seats))
  )
    return null;
  return { mode, rules, deadline, firstXof };
}

/** Les places gardées par des paiements en cours ne dépassent pas la part permise. */
async function reservable(
  db: Database | Tx,
  event: Event,
  rules: Rules,
  order: Order,
  seats: { category: string }[],
) {
  const [stock, held] = await Promise.all([
    stockOf(db, event),
    db
      .select({ category: orderSeats.category })
      .from(orderSeats)
      .innerJoin(orders, eq(orders.id, orderSeats.orderId))
      .innerJoin(instalmentPlans, eq(instalmentPlans.orderId, orders.id))
      .where(
        and(
          eq(orders.eventId, event.id),
          ne(orders.id, order.id),
          eq(instalmentPlans.mode, 'reserved'),
          sql`(${orders.status} = 'plan' or (${orders.status} = 'pending' and ${orders.expiresAt} > now()))`,
        ),
      ),
  ]);
  const taken = countBy(held);
  return [...countBy(seats)].every(([category, n]) => {
    const room = stock.find((s) => s.category === category)?.room ?? 0;
    return (
      (taken.get(category) ?? 0) + n <=
      Math.floor((room * rules.reservePercent) / 100)
    );
  });
}

/** Le client a accepté les conditions : elles sont figées avant qu'il paie. */
export function openPlan(db: Database, orderId: string, amountXof: number) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for('update');
    // Une demande à la fois par événement : la part gardée n'est jamais dépassée.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`plan:${order.eventId}`}))`,
    );
    const offer = await offerOf(tx, order, await eventOf(tx, order.eventId));
    if (!offer)
      throw new ConflictException(
        'Le paiement en plusieurs fois n’est plus possible pour ces places. Payez en une fois, ou choisissez d’autres places.',
      );
    checkAmount(amountXof, order.totalXof, offer.firstXof, offer.rules);
    const { mode, rules, deadline } = offer;
    await tx
      .insert(instalmentPlans)
      .values({ orderId, mode, rules, deadline })
      .onConflictDoUpdate({
        target: instalmentPlans.orderId,
        set: { mode, rules, deadline },
        setWhere: isNull(instalmentPlans.startedAt),
      });
  });
}

const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
function checkAmount(
  amountXof: number,
  leftXof: number,
  leastXof: number,
  rules: Rules,
) {
  if (amountXof > leftXof)
    throw new BadRequestException(
      `Il ne reste que ${francs(leftXof)} à payer.`,
    );
  if (amountXof < leastXof)
    throw new BadRequestException(
      leastXof === leftXof
        ? `C’est votre dernier versement : payez les ${francs(leftXof)} restants.`
        : `Versez au moins ${francs(leastXof)}.`,
    );
  const after = leftXof - amountXof;
  if (after && after < rules.minPaymentXof)
    throw new BadRequestException(
      `Il resterait ${francs(after)}, moins que le versement minimum. Payez les ${francs(leftXof)} d’un coup, ou versez un peu moins.`,
    );
}

// ---------- Pendant ----------
const count = async (db: Database | Tx, orderId: string) =>
  db.$count(
    payments,
    and(
      eq(payments.orderId, orderId),
      eq(payments.instalment, true),
      eq(payments.status, 'succeeded'),
    ),
  );

/**
 * Prépare un versement suivant. Pour le dernier, les places sont retenues avant de payer :
 * l'argent ne part jamais sans place en face.
 */
export async function prepare(
  db: Database,
  orderId: string,
  amountXof: number,
) {
  const done = await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .for('update');
    const plan = await planOf(tx, orderId);
    if (order.status !== 'plan' || !plan || plan.closedAt)
      throw new ConflictException('Ce paiement en plusieurs fois est terminé.');
    if (plan.deadline <= new Date())
      throw new ConflictException('La date limite de paiement est passée.');
    const leftXof = order.totalXof - plan.paidXof;
    const paymentsLeft = plan.rules.maxPayments - (await count(tx, orderId));
    checkAmount(
      amountXof,
      leftXof,
      leastOf(plan.rules, leftXof, paymentsLeft),
      plan.rules,
    );
    if (plan.mode === 'reserved') return 'ok';
    const event = await eventOf(tx, order.eventId);
    if (soldOut(await stockOf(tx, event), await seatsOf(tx, orderId))) {
      await close(tx, order, plan, 'soldout');
      return 'soldout';
    }
    if (amountXof < leftXof) return 'ok';
    const held = await hold(tx, order, plan, event);
    return held === 'none' ? 'busy' : held;
  });
  if (done === 'soldout')
    throw new ConflictException(
      'Il n’y a plus assez de places. Votre argent vous est rendu : regardez cette page.',
    );
  if (done === 'busy')
    throw new ConflictException(
      'Les dernières places sont en cours d’achat. Réessayez dans quelques minutes.',
    );
  // Rien n'est payé tant que le client n'a pas vu ses nouvelles places.
  if (done === 'moved')
    throw new ConflictException(
      'Vos places ont changé : les premières ont été vendues. Regardez les nouvelles, puis payez.',
    );
}

/**
 * Retient les places du dernier versement : celles choisies au départ si elles sont libres,
 * sinon d'autres de la même catégorie, côte à côte si possible.
 */
async function hold(tx: Tx, order: Order, plan: Plan, event: Event) {
  const until = new Date(Date.now() + plan.rules.holdMinutes * 60_000);
  const seats = await seatsOf(tx, order.id);
  const keep = () =>
    tx
      .update(instalmentPlans)
      .set({ holdUntil: until })
      .where(eq(instalmentPlans.orderId, order.id));
  if (seats.every((s) => s.active)) {
    await keep();
    return 'ok' as const;
  }
  // Une commande en cours de validation est verrouillée : on ne l'attend pas.
  await tx.execute(sql`
    with gone as (
      select id from orders
       where event_id = ${event.id} and status = 'pending' and expires_at < now()
         for update skip locked),
    done as (update orders set status = 'expired' where id in (select id from gone))
    update order_seats set active = false where order_id in (select id from gone)`);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`hold:${event.id}`}))`,
  );
  const types = await typesOf(tx, event.id);
  const open = onSale(event.plan, event.zones, event.paper);
  for (let attempt = 0; attempt < 5; attempt++) {
    const rows = await tx
      .select({ seat: orderSeats.seat })
      .from(orderSeats)
      .where(
        and(eq(orderSeats.eventId, event.id), eq(orderSeats.active, true)),
      );
    const busy = new Set(rows.map((r) => r.seat));
    const next = new Map<string, string>();
    for (const [category, n] of countBy(seats)) {
      const free = new Set(
        [...open]
          .filter(([id, i]) => types[i]?.name === category && !busy.has(id))
          .map(([id]) => id),
      );
      const mine = seats.filter((s) => s.category === category);
      const lost = mine.filter((s) => !free.has(s.seat));
      if (!lost.length) continue;
      // Un groupe reste ensemble : on le déplace en entier s'il y a une suite de places.
      const together = pick(event.plan, new Set(free), n);
      if (!together) return 'none' as const;
      if (inRow(together)) {
        mine.forEach((s, i) => next.set(s.id, together[i]));
        continue;
      }
      mine.forEach((s) => free.delete(s.seat));
      const others = pick(event.plan, free, lost.length)!;
      lost.forEach((s, i) => next.set(s.id, others[i]));
    }
    try {
      await tx.transaction(async (sub) => {
        for (const s of seats)
          await sub
            .update(orderSeats)
            .set({ seat: next.get(s.id) ?? s.seat, active: true })
            .where(eq(orderSeats.id, s.id));
      });
    } catch (error) {
      // Quelqu'un vient de prendre une de ces places : on recommence avec les autres.
      if (!duplicate(error)) throw error;
      continue;
    }
    await keep();
    return next.size ? ('moved' as const) : ('ok' as const);
  }
  return 'none' as const;
}
const inRow = (ids: string[]) =>
  ids.every((id, i) => {
    const at = /^(.*-)(\d+)$/.exec(id);
    const before = i ? /^(.*-)(\d+)$/.exec(ids[i - 1]) : null;
    return (
      !i ||
      (!!at && !!before && at[1] === before[1] && +at[2] === +before[2] + 1)
    );
  });
const duplicate = (error: unknown): boolean => {
  const e = error as { code?: string; cause?: unknown } | null;
  return !!e && (e.code === '23505' || (!!e.cause && duplicate(e.cause)));
};

/**
 * Un versement confirmé. Renvoie faux s'il ne sert à rien : il sera rendu en entier.
 * `give` remet les billets, `reclaim` reprend des places dont la réservation a expiré.
 */
export async function receive(
  tx: Tx,
  payment: { orderId: string; amountXof: number },
  give: () => Promise<boolean>,
  reclaim: (order: Order) => Promise<boolean>,
) {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, payment.orderId))
    .for('update');
  const plan = await planOf(tx, order.id);
  if (!plan || plan.closedAt || order.status === 'paid') return false;
  const mine = eq(instalmentPlans.orderId, order.id);
  if (!plan.startedAt) {
    const [event] = await tx
      .select()
      .from(events)
      .where(eq(events.id, order.eventId))
      .for('share');
    if (event.status !== 'published' || !(await promoHolds(tx, order)))
      return false;
    const seats = await seatsOf(tx, order.id);
    const stock = await stockOf(tx, event);
    if (plan.mode === 'reserved') {
      if (order.status !== 'pending' && !(await reclaim(order))) return false;
    } else {
      // Ses propres places ne comptent pas comme vendues : la commande est encore « en attente ».
      if (!enough(stock, seats)) return false;
      await tx
        .update(orderSeats)
        .set({ active: false })
        .where(eq(orderSeats.orderId, order.id));
    }
    await tx
      .update(orders)
      .set({ status: 'plan', expiresAt: closesAt(plan.deadline) })
      .where(eq(orders.id, order.id));
    await tx
      .update(instalmentPlans)
      .set({
        startedAt: new Date(),
        paidXof: payment.amountXof,
        // Il connaît déjà la situation du moment : seule une baisse lui est annoncée.
        toldLevel: alertOf(plan.rules, stock, seats).level,
        // Les rappels déjà passés ne partent pas en retard.
        toldDays: Math.ceil(daysUntil(plan.deadline)),
      })
      .where(mine);
    return true;
  }
  if (order.status !== 'plan') return false;
  const paidXof = plan.paidXof + payment.amountXof;
  // Deux versements se sont croisés : celui-ci est en trop.
  if (paidXof > order.totalXof) return false;
  if (paidXof < order.totalXof) {
    await tx
      .update(instalmentPlans)
      // Payer après un report, c'est garder sa commande.
      .set({ paidXof, postponedAt: null })
      .where(mine);
    return true;
  }
  const event = await eventOf(tx, order.eventId);
  const held =
    plan.mode === 'reserved' || (await hold(tx, order, plan, event)) !== 'none';
  if (!held || !(await give())) {
    await close(
      tx,
      order,
      plan,
      event.status === 'cancelled' ? 'cancelled' : 'soldout',
    );
    return false;
  }
  await tx
    .update(instalmentPlans)
    .set({
      paidXof,
      toldPaidXof: paidXof,
      holdUntil: null,
      postponedAt: null,
      closedAt: new Date(),
      closeToldAt: new Date(),
    })
    .where(mine);
  return true;
}

/** Payé en une fois alors que des versements étaient partis : ils sont rendus en entier. */
export async function drop(tx: Tx, orderId: string) {
  const plan = await planOf(tx, orderId);
  if (!plan || plan.closedAt) return;
  await tx
    .update(payments)
    .set({ status: 'refund_due' })
    .where(
      and(
        eq(payments.orderId, orderId),
        eq(payments.instalment, true),
        eq(payments.status, 'succeeded'),
      ),
    );
  await tx
    .update(instalmentPlans)
    .set({ closedAt: new Date(), closeToldAt: new Date(), holdUntil: null })
    .where(eq(instalmentPlans.orderId, orderId));
}

// ---------- Arrêt ----------
/** Arrête un paiement en cours : places rendues, versements à rembourser selon les règles acceptées. */
export async function close(tx: Tx, order: Order, plan: Plan, cause: Cause) {
  const paid = await tx
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.orderId, order.id),
        eq(payments.instalment, true),
        eq(payments.status, 'succeeded'),
      ),
    )
    .orderBy(asc(payments.id));
  let total = 0,
    fees = 0;
  for (const p of paid) {
    const { refundXof, feeXof } = backOf(plan.rules, cause, p.amountXof);
    total += refundXof;
    fees += feeXof;
    await tx
      .update(payments)
      .set({ refundXof, ...(refundXof ? { status: 'refund_due' } : {}) })
      .where(eq(payments.id, p.id));
  }
  await tx
    .update(orders)
    .set({ status: cause === 'cancelled' ? 'cancelled' : 'expired' })
    .where(eq(orders.id, order.id));
  await tx
    .update(orderSeats)
    .set({ active: false })
    .where(eq(orderSeats.orderId, order.id));
  await tx
    .update(instalmentPlans)
    .set({
      closedAt: new Date(),
      closedAs: cause,
      refundXof: total,
      organizerFeeXof:
        plan.rules.refunds[cause].fees === 'organizer' ? fees : 0,
      holdUntil: null,
    })
    .where(eq(instalmentPlans.orderId, order.id));
  return total;
}

/** Le client s'arrête de lui-même. Après un report sans réponse, les règles du report s'appliquent. */
export function quit(db: Database, token: string) {
  return db.transaction(async (tx) => {
    const { order, plan } = await running(tx, token);
    await close(tx, order, plan, plan.postponedAt ? 'postponed' : 'quit');
  });
}
/** Après un report : il garde ses versements pour la nouvelle date. */
export function keep(db: Database, token: string) {
  return db.transaction(async (tx) => {
    const { order } = await running(tx, token);
    await tx
      .update(instalmentPlans)
      .set({ postponedAt: null })
      .where(eq(instalmentPlans.orderId, order.id));
  });
}
async function running(tx: Tx, token: string) {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.token, token))
    .for('update');
  if (!order) throw new NotFoundException('Commande introuvable.');
  const plan = await planOf(tx, order.id);
  if (order.status !== 'plan' || !plan || plan.closedAt)
    throw new ConflictException('Ce paiement en plusieurs fois est terminé.');
  return { order, plan };
}

/** Tous les paiements en cours d'un événement qu'on annule. */
export async function closeAll(tx: Tx, eventId: string) {
  const open = await openOf(tx, eventId);
  let refundXof = 0;
  for (const { order, plan } of open)
    refundXof += await close(tx, order, plan, 'cancelled');
  const refundCount = open.length
    ? await tx.$count(
        payments,
        and(
          eq(payments.status, 'refund_due'),
          eq(payments.instalment, true),
          inArray(
            payments.orderId,
            open.map((o) => o.order.id),
          ),
        ),
      )
    : 0;
  return { count: open.length, refundCount, refundXof };
}
async function openOf(tx: Tx, eventId: string) {
  return tx
    .select({ order: orders, plan: instalmentPlans })
    .from(orders)
    .innerJoin(instalmentPlans, eq(instalmentPlans.orderId, orders.id))
    .where(and(eq(orders.eventId, eventId), eq(orders.status, 'plan')))
    .orderBy(asc(orders.id))
    .for('update');
}
/** Laisse au moins deux jours pour finir quand l'événement est avancé. */
const SHORT_MS = 2 * 86_400_000;
/** Nouvelle date limite. Si l'événement change de jour ou de lieu, chacun choisit de garder ou non. */
export async function moveAll(tx: Tx, event: Event, postponed: boolean) {
  for (const { order, plan } of await openOf(tx, event.id)) {
    const wanted = deadlineOf(plan.rules, event.startsAt).getTime();
    const soon = Math.min(
      Date.now() + SHORT_MS,
      event.doorsAt.getTime(),
      Math.max(plan.deadline.getTime(), wanted),
    );
    const deadline = new Date(Math.max(wanted, soon));
    await tx
      .update(instalmentPlans)
      .set({
        deadline,
        ...(postponed && { postponedAt: new Date(), postponeToldAt: null }),
        toldDays: Math.ceil(daysUntil(deadline)),
      })
      .where(eq(instalmentPlans.orderId, order.id));
    await tx
      .update(orders)
      .set({ expiresAt: closesAt(deadline) })
      .where(eq(orders.id, order.id));
  }
}

// ---------- Ce que voit le client ----------
const terms = (rules: Rules) => ({
  maxPayments: rules.maxPayments,
  minPaymentXof: rules.minPaymentXof,
  feePercent: rules.feePercent,
  refunds: Object.fromEntries(
    Object.entries(rules.refunds).map(([k, r]) => [
      k,
      {
        percent: r.percent,
        minusFees: r.fees === 'client' && !!rules.feePercent,
      },
    ]),
  ),
});

/** Proposition avant de payer, ou paiement en cours ou arrêté. */
export async function planView(db: Database, order: Order, event: Event) {
  if (order.status === 'pending') {
    const offer = await offerOf(db, order, event);
    return {
      offer: offer && {
        mode: offer.mode,
        firstXof: offer.firstXof,
        deadline: offer.deadline,
        ...terms(offer.rules),
      },
      plan: null,
    };
  }
  const plan = await planOf(db, order.id);
  if (!plan?.startedAt) return { offer: null, plan: null };
  const [paid, seats, stock] = await Promise.all([
    db
      .select({
        amountXof: payments.amountXof,
        method: payments.method,
        at: payments.confirmedAt,
        status: payments.status,
        refundXof: payments.refundXof,
      })
      .from(payments)
      .where(
        and(
          eq(payments.orderId, order.id),
          eq(payments.instalment, true),
          inArray(payments.status, ['succeeded', 'refund_due', 'refunded']),
          // Un versement en trop est montré avec les remboursements.
          sql`(${payments.status} = 'succeeded' or ${payments.refundXof} is not null)`,
        ),
      )
      .orderBy(asc(payments.confirmedAt)),
    seatsOf(db, order.id),
    plan.closedAt ? [] : stockOf(db, event),
  ]);
  const mine = countBy(seats);
  const leftXof = order.totalXof - plan.paidXof;
  const paymentsLeft = Math.max(1, plan.rules.maxPayments - paid.length);
  const quitting = plan.postponedAt ? 'postponed' : 'quit';
  return {
    offer: null,
    plan: {
      mode: plan.mode,
      ...terms(plan.rules),
      startedAt: plan.startedAt,
      deadline: plan.deadline,
      paidXof: plan.paidXof,
      leftXof,
      paymentsLeft,
      leastXof: leastOf(plan.rules, leftXof, paymentsLeft),
      payments: paid.map(({ amountXof, method, at }) => ({
        amountXof,
        method,
        at,
      })),
      /** Places du dernier versement, retenues jusqu'à cette heure. */
      holdUntil:
        plan.holdUntil && plan.holdUntil > new Date() ? plan.holdUntil : null,
      /** Billets qui restent dans ses catégories ; inutile quand sa place est gardée. */
      stock:
        plan.mode === 'free'
          ? stock
              .filter((s) => mine.has(s.category))
              .map(({ category, left, percent }) => ({
                category,
                left: Math.max(0, left),
                percent: Math.round(percent),
              }))
          : [],
      postponed: !!plan.postponedAt,
      closedAs: plan.closedAs,
      /** S'il s'arrête maintenant : ce qu'il récupère. */
      quitXof: paid.reduce(
        (n, p) => n + backOf(plan.rules, quitting, p.amountXof).refundXof,
        0,
      ),
      refundXof: plan.refundXof,
    },
  };
}
