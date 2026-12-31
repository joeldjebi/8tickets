import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import {
  claims,
  events,
  insurerEvents,
  insurers,
  orders,
  orderSeats,
  payments,
  policies,
  resales,
} from '../db/schema.js';
import type { Holder, seatsOf } from '../passes/holder.js';
import { refOf } from '../passes/seal.js';
import { usedSeats } from '../resale/resales.js';
import {
  type Cover,
  insuranceRules,
  lastAskOf,
  premiumOf,
} from './insurance.rules.js';

type Event = typeof events.$inferSelect;
type Order = typeof orders.$inferSelect;
export type Insurer = typeof insurers.$inferSelect;
export type Claim = typeof claims.$inferSelect;

// ---------- Avant de payer ----------
/**
 * Une seule compagnie par événement : d'abord celle qui l'a choisi, sinon celle qui les couvre tous.
 * À égalité, la moins chère pour le client.
 */
async function insurerOf(db: Database | Tx, event: Event) {
  const [list, chosen] = await Promise.all([
    db
      .select()
      .from(insurers)
      .where(and(isNull(insurers.pausedAt), isNotNull(insurers.offerAt)))
      .orderBy(asc(insurers.rateBp), asc(insurers.createdAt)),
    db.select().from(insurerEvents),
  ]);
  const usable = list.filter(
    (i) =>
      i.rateBp > 0 &&
      i.cases.length &&
      lastAskOf(i.closeHours, event.startsAt) > new Date(),
  );
  const own = (i: Insurer) => chosen.filter((c) => c.insurerId === i.id);
  return (
    usable.find((i) => own(i).some((c) => c.eventId === event.id)) ??
    usable.find((i) => !own(i).length)
  );
}

/** L'assurance proposée pour cette commande : une ligne par place assurable. */
async function quote(db: Database | Tx, order: Order, event: Event) {
  if (order.status !== 'pending' || order.resaleId) return null;
  if (event.status !== 'published' || event.insuranceOff) return null;
  if (!(await insuranceRules(db)).on) return null;
  const insurer = await insurerOf(db, event);
  if (!insurer) return null;
  const seats = await db
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.orderId, order.id));
  // Se faire rembourser la place payée en gardant l'offerte reviendrait à entrer gratuitement.
  if (seats.some((s) => !s.priceXof && s.discountXof)) return null;
  const lines = seats
    .filter((s) => s.priceXof >= Math.max(1, insurer.minPriceXof))
    .map((s) => ({
      seatId: s.id,
      priceXof: s.priceXof,
      ...premiumOf(insurer, s.priceXof),
    }));
  return lines.length ? { insurer, lines } : null;
}

/** Pose ou retire l'assurance d'une commande déjà verrouillée, et refait son total. */
async function write(tx: Tx, order: Order, event: Event, on: boolean) {
  const found = on ? await quote(tx, order, event) : null;
  if (on && !found) return false;
  await tx.delete(policies).where(eq(policies.orderId, order.id));
  if (found)
    await tx.insert(policies).values(
      found.lines.map((l) => ({
        ...l,
        orderId: order.id,
        insurerId: found.insurer.id,
        cases: found.insurer.cases,
        closeHours: found.insurer.closeHours,
      })),
    );
  const insuranceXof = found?.lines.reduce((n, l) => n + l.premiumXof, 0) ?? 0;
  await tx
    .update(orders)
    .set({
      insuranceXof,
      totalXof: order.totalXof - order.insuranceXof + insuranceXof,
    })
    .where(eq(orders.id, order.id));
  return true;
}
const eventOf = async (db: Database | Tx, id: string) =>
  (await db.select().from(events).where(eq(events.id, id)))[0];

/** Le client coche ou décoche la case. */
export function insure(db: Database, token: string, on: boolean) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.token, token))
      .for('update');
    if (!order) throw new NotFoundException('Commande introuvable.');
    if (order.status !== 'pending' || order.expiresAt <= new Date())
      throw new ConflictException(
        'Le temps est écoulé. Choisissez à nouveau vos places.',
      );
    if (!!order.insuranceXof === on) return;
    if (
      await tx.$count(
        payments,
        and(eq(payments.orderId, order.id), eq(payments.status, 'pending')),
      )
    )
      throw new ConflictException(
        'Un paiement est déjà lancé : le prix ne peut plus changer.',
      );
    if (!(await write(tx, order, await eventOf(tx, order.eventId), on)))
      throw new BadRequestException(
        'L’assurance n’est pas proposée pour ces places.',
      );
  });
}

/** Le prix des places vient de changer (code promo) : l'assurance suit, ou s'en va si plus rien n'est assurable. */
export async function reinsure(tx: Tx, orderId: string) {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!order.insuranceXof) return;
  const event = await eventOf(tx, order.eventId);
  if (!(await write(tx, order, event, true)))
    await write(tx, order, event, false);
}

/** Ce que montre la page de paiement. */
export async function insuranceView(
  db: Database | Tx,
  order: Order,
  event: Event,
) {
  const mine = await db
    .select({ policy: policies, insurer: insurers.name })
    .from(policies)
    .innerJoin(insurers, eq(insurers.id, policies.insurerId))
    .where(eq(policies.orderId, order.id));
  if (mine.length) {
    const { cases, closeHours } = mine[0].policy;
    return {
      on: true,
      insurer: mine[0].insurer,
      premiumXof: order.insuranceXof,
      coverXof: mine.reduce((n, m) => n + m.policy.priceXof, 0),
      seats: mine.length,
      cases,
      lastAt: lastAskOf(closeHours, event.startsAt),
    };
  }
  const found = await quote(db, order, event);
  return (
    found && {
      on: false,
      insurer: found.insurer.name,
      premiumXof: found.lines.reduce((n, l) => n + l.premiumXof, 0),
      coverXof: found.lines.reduce((n, l) => n + l.priceXof, 0),
      seats: found.lines.length,
      cases: found.insurer.cases,
      lastAt: lastAskOf(found.insurer.closeHours, event.startsAt),
    }
  );
}

// ---------- Après : le billet assuré ----------
export interface InsuredState {
  state: 'insured' | 'sent' | 'accepted';
  ref: string;
  insurer: string;
  /** Prix du billet, rendu en entier. */
  amountXof: number;
  premiumXof: number;
  cases: Cover[];
  /** Dernier moment pour demander. */
  lastAt: Date;
  /** Il peut demander maintenant. */
  canAsk: boolean;
  /** Date du dernier changement. */
  at: Date | null;
  /** La compagnie doit répondre avant. */
  dueAt: Date | null;
  /** Une demande d'avant a été refusée, ou s'est arrêtée : pourquoi. */
  reason: string | null;
  refundedAt: Date | null;
}

/** Pour chaque place de l'acheteur : assurée, demande en cours, ou remboursée. */
export async function insuredStates(
  db: Database | Tx,
  { order, pass }: Holder,
  seats: Awaited<ReturnType<typeof seatsOf>>,
  event: Event,
) {
  const states = new Map<string, InsuredState>();
  // Celui qui a payé, et lui seul : c'est lui qu'on rembourse.
  if (pass || !order.insuranceXof || !order.paidAt) return states;
  const rows = await db
    .select({ policy: policies, insurer: insurers.name })
    .from(policies)
    .innerJoin(insurers, eq(insurers.id, policies.insurerId))
    .where(eq(policies.orderId, order.id));
  if (!rows.length) return states;
  const [asked, used, selling] = await Promise.all([
    db
      .select()
      .from(claims)
      .where(
        inArray(
          claims.policyId,
          rows.map((r) => r.policy.id),
        ),
      )
      .orderBy(desc(claims.createdAt)),
    usedSeats(
      db,
      rows.map((r) => r.policy.seatId),
    ),
    db
      .select({ seatId: resales.seatId })
      .from(resales)
      .where(
        and(
          eq(resales.orderId, order.id),
          inArray(resales.status, ['requested', 'listed']),
        ),
      ),
  ]);
  for (const { seat, sent } of seats) {
    const row = rows.find((r) => r.policy.seatId === seat.id);
    if (!row) continue;
    const { policy } = row;
    const last = asked.find((c) => c.policyId === policy.id);
    const open = last?.status === 'sent' || last?.status === 'accepted';
    // Envoyé ou revendu : l'assurance ne suit pas le nouveau porteur.
    if (!open && (sent || used.has(seat.id) || event.status !== 'published'))
      continue;
    const lastAt = lastAskOf(policy.closeHours, event.startsAt);
    states.set(seat.id, {
      state: open ? (last.status as 'sent' | 'accepted') : 'insured',
      ref: refOf(seat.id),
      insurer: row.insurer,
      amountXof: policy.priceXof,
      premiumXof: policy.premiumXof,
      cases: policy.cases,
      lastAt,
      canAsk:
        !open &&
        lastAt > new Date() &&
        !selling.some((r) => r.seatId === seat.id),
      at: last?.changedAt ?? null,
      dueAt: last?.status === 'sent' ? last.dueAt : null,
      reason: last && !open && last.status !== 'cancelled' ? last.reason : null,
      refundedAt: last?.refundedAt ?? null,
    });
  }
  return states;
}

/** Une demande attend sa réponse : le billet ne peut être ni envoyé, ni revendu. */
export const claimOn = (db: Database | Tx, seatId: string) =>
  db
    .select({ id: claims.id })
    .from(claims)
    .innerJoin(policies, eq(policies.id, claims.policyId))
    .where(and(eq(policies.seatId, seatId), eq(claims.status, 'sent')))
    .then((l) => l.length > 0);

/**
 * Événement annulé : l'organisateur rembourse, l'assurance n'a plus à répondre.
 * Renvoie ce que chaque commande a déjà récupéré par l'assurance.
 */
export async function cancelClaims(tx: Tx, eventId: string) {
  const mine = tx
    .select({ id: policies.id })
    .from(policies)
    .innerJoin(orders, eq(orders.id, policies.orderId))
    .where(eq(orders.eventId, eventId));
  await tx
    .update(claims)
    .set({
      status: 'closed',
      reason: 'L’événement est annulé : vous êtes remboursé.',
      changedAt: new Date(),
      // L'e-mail d'annulation le dit déjà.
      toldAs: 'closed',
    })
    .where(and(inArray(claims.policyId, mine), eq(claims.status, 'sent')));
  return tx
    .select({
      orderId: policies.orderId,
      seatId: policies.seatId,
      priceXof: policies.priceXof,
    })
    .from(claims)
    .innerJoin(policies, eq(policies.id, claims.policyId))
    .where(and(inArray(claims.policyId, mine), eq(claims.status, 'accepted')));
}

// ---------- L'argent ----------
export interface Accounts {
  id: string;
  policies: number;
  premiumsXof: number;
  commissionXof: number;
  resoldXof: number;
  recoveredXof: number;
  depositsXof: number;
  payoutsXof: number;
  claimsXof: number;
  refundedXof: number;
  /** Gardé pour elle par 8Tickets. Négatif : elle doit de l'argent. */
  keptXof: number;
  /** Demandes acceptées, pas encore rendues aux clients. */
  dueXof: number;
}
/**
 * L'argent de chaque compagnie. Une assurance compte dès que la commande est payée.
 * Événement annulé : elle est rendue au client, sauf pour un billet que la compagnie avait déjà
 * remboursé ou que le client avait revendu ; et le prix du billet remboursé revient à la compagnie.
 */
export async function accountsOf(db: Database | Tx, id?: string) {
  const { rows } = await db.execute<Accounts & Record<string, unknown>>(sql`
    with p as (
      select p.*, o.status as sale, e.status as event, c.status as claim, c.refunded_at,
             r.back_xof as back, r.status as resale
        from policies p
        join orders o on o.id = p.order_id
        join events e on e.id = o.event_id
        left join claims c on c.policy_id = p.id and c.status = 'accepted'
        left join resales r on r.claim_id = c.id and r.status = 'sold'
       where o.paid_at is not null),
    kept as (
      select * from p where sale = 'paid' or claim = 'accepted'
          or exists (select 1 from resales s where s.seat_id = p.seat_id and s.status = 'sold' and s.claim_id is null)),
    sums as (
      select i.id,
        (select count(*)::int from kept where insurer_id = i.id) as policies,
        (select coalesce(sum(premium_xof), 0)::float8 from kept where insurer_id = i.id) as "premiumsXof",
        (select coalesce(sum(commission_xof), 0)::float8 from kept where insurer_id = i.id) as "commissionXof",
        (select coalesce(sum(back), 0)::float8 from p where insurer_id = i.id and event <> 'cancelled') as "resoldXof",
        (select coalesce(sum(price_xof), 0)::float8 from p where insurer_id = i.id and event = 'cancelled' and claim = 'accepted') as "recoveredXof",
        (select coalesce(sum(price_xof), 0)::float8 from p where insurer_id = i.id and claim = 'accepted') as "claimsXof",
        (select coalesce(sum(price_xof), 0)::float8 from p where insurer_id = i.id and refunded_at is not null) as "refundedXof",
        (select coalesce(sum(amount_xof), 0)::float8 from insurer_moves where insurer_id = i.id and cancelled_at is null and kind = 'deposit') as "depositsXof",
        (select coalesce(sum(amount_xof), 0)::float8 from insurer_moves where insurer_id = i.id and cancelled_at is null and kind = 'payout') as "payoutsXof"
      from insurers i where true ${id ? sql`and i.id = ${id}` : sql``})
    select *, ("premiumsXof" - "commissionXof" + "resoldXof" + "recoveredXof" + "depositsXof" - "payoutsXof" - "refundedXof") as "keptXof",
           ("claimsXof" - "refundedXof") as "dueXof"
      from sums`);
  return rows as Accounts[];
}

const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;

/** Demandes rendues aux clients. 8Tickets n'avance rien : l'argent gardé pour la compagnie doit suffire. */
export async function payClaims(
  tx: Tx,
  ids: string[],
  how: { refundedAt: Date; refundReference: string | null },
) {
  const rows = await tx
    .select({ id: claims.id, policy: policies })
    .from(claims)
    .innerJoin(policies, eq(policies.id, claims.policyId))
    .where(
      and(
        inArray(claims.id, ids),
        eq(claims.status, 'accepted'),
        isNull(claims.refundedAt),
      ),
    );
  for (const id of new Set(rows.map((r) => r.policy.insurerId))) {
    const [insurer] = await tx
      .select()
      .from(insurers)
      .where(eq(insurers.id, id))
      .for('update');
    const [{ keptXof }] = await accountsOf(tx, id);
    const need = rows
      .filter((r) => r.policy.insurerId === id)
      .reduce((n, r) => n + r.policy.priceXof, 0);
    if (need > keptXof)
      throw new BadRequestException(
        `Il manque ${francs(need - keptXof)} pour rembourser : « ${insurer.name} » doit d’abord vous envoyer cette somme.`,
      );
  }
  if (!rows.length) return [];
  const done = await tx
    .update(claims)
    .set(how)
    .where(
      and(
        inArray(
          claims.id,
          rows.map((r) => r.id),
        ),
        isNull(claims.refundedAt),
      ),
    )
    .returning({ id: claims.id });
  return rows
    .filter((r) => done.some((d) => d.id === r.id))
    .map((r) => ({ orderId: r.policy.orderId, amountXof: r.policy.priceXof }));
}
export async function unpayClaim(db: Database, id: string) {
  const [done] = await db
    .update(claims)
    .set({ refundedAt: null, refundReference: null })
    .where(and(eq(claims.id, id), isNotNull(claims.refundedAt)))
    .returning();
  return done
    ? db
        .select({ orderId: policies.orderId, amountXof: policies.priceXof })
        .from(policies)
        .where(eq(policies.id, done.policyId))
    : [];
}
