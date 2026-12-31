import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { and, count, eq, gt, ne, or } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import {
  events,
  orders,
  orderSeats,
  payments,
  promos,
  settings,
  ticketTypes,
} from '../db/schema.js';
import { reinsure } from '../insurance/insurance.js';
import { commissionOf } from '../orders/commission.js';

type Promo = typeof promos.$inferSelect;
type Order = typeof orders.$inferSelect;

const UNKNOWN = 'Ce code n’est pas valable pour cet événement.';

const concerns = (promo: Pick<Promo, 'categories'>, category: string) =>
  !promo.categories || promo.categories.includes(category);

/**
 * Remise de chaque place, jamais plus que son prix.
 * « 1 acheté, 1 offert » : dans une même catégorie, une place sur deux ne coûte rien.
 */
export function discounts(
  promo: Pick<Promo, 'percent' | 'amountXof' | 'oneFree' | 'categories'>,
  seats: { category: string; full: number }[],
) {
  const seen = new Map<string, number>();
  return seats.map(({ category, full }) => {
    if (!concerns(promo, category)) return 0;
    if (promo.oneFree) {
      const n = (seen.get(category) ?? 0) + 1;
      seen.set(category, n);
      return n % 2 ? 0 : full;
    }
    return Math.min(
      full,
      promo.amountXof ?? Math.round((full * promo.percent!) / 100),
    );
  });
}

/** Réglage où le super admin dit si les organisateurs peuvent faire des réductions. */
const KEY = 'promos';
export async function defaultPromos(db: Database | Tx) {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return row?.enabled ?? true;
}
export async function setDefaultPromos(db: Database | Tx, enabled: boolean) {
  await db
    .insert(settings)
    .values({ key: KEY, enabled })
    .onConflictDoUpdate({ target: settings.key, set: { enabled } });
}
export const promosOn = async (
  db: Database | Tx,
  event: { promosAllowed: boolean | null },
) => event.promosAllowed ?? (await defaultPromos(db));
async function allowedFor(db: Database | Tx, eventId: string) {
  const [event] = await db
    .select({ promosAllowed: events.promosAllowed })
    .from(events)
    .where(eq(events.id, eventId));
  return promosOn(db, event);
}

/** Places déjà prises à ce tarif, payées ou retenues, sans compter une commande. */
async function used(tx: Tx, promoId: string, except: string) {
  const [{ n }] = await tx
    .select({ n: count() })
    .from(orderSeats)
    .innerJoin(orders, eq(orders.id, orderSeats.orderId))
    .where(
      and(
        eq(orders.promoId, promoId),
        ne(orders.id, except),
        gt(orderSeats.discountXof, 0),
        or(
          // Payé en plusieurs fois : le tarif est promis, même sans place gardée.
          eq(orders.status, 'plan'),
          and(eq(orderSeats.active, true), eq(orders.status, 'paid')),
          and(
            eq(orderSeats.active, true),
            eq(orders.status, 'pending'),
            gt(orders.expiresAt, new Date()),
          ),
        ),
      ),
    );
  return n;
}

/**
 * Applique un code à une commande pas encore payée, ou le retire (`code` vide).
 * Le prix des places baisse : la commission suit, et rien n'est offert par 8Tickets.
 */
export function applyPromo(
  db: Database,
  token: string,
  code: string,
  feeXof: number,
) {
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.token, token))
      .for('update');
    if (!order) throw new NotFoundException('Commande introuvable.');
    // Sa place n'est pas à elle : recalculer son prix la rendrait gratuite.
    if (order.resaleId)
      throw new BadRequestException(
        'Les codes promo ne valent pas pour un billet en revente.',
      );
    if (order.status !== 'pending' || order.expiresAt <= new Date())
      throw new ConflictException(
        'Le temps est écoulé. Choisissez à nouveau vos places.',
      );
    const [started] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(eq(payments.orderId, order.id), eq(payments.status, 'pending')),
      )
      .limit(1);
    if (started)
      throw new ConflictException(
        'Un paiement est déjà lancé : le prix ne peut plus changer.',
      );
    const seats = await tx
      .select()
      .from(orderSeats)
      .where(eq(orderSeats.orderId, order.id));
    const promo = code ? await find(tx, order.eventId, code) : null;
    const priced = seats.map((s) => ({
      ...s,
      full: s.priceXof + s.discountXof,
    }));
    const off = promo ? discounts(promo, priced) : [];
    const next = priced.map((s, i) => ({ ...s, off: off[i] ?? 0 }));
    if (promo) {
      const mine = next.filter((s) => s.off > 0).length;
      if (
        !mine &&
        promo.oneFree &&
        next.some((s) => s.full > 0 && concerns(promo, s.category))
      )
        throw new BadRequestException(
          'Prenez au moins 2 places de la même catégorie : la deuxième est offerte.',
        );
      if (!mine)
        throw new BadRequestException(
          promo.categories
            ? `Ce code vaut seulement pour : ${promo.categories.join(', ')}.`
            : 'Ces places sont déjà gratuites.',
        );
      if (promo.maxSeats !== null) {
        const left = promo.maxSeats - (await used(tx, promo.id, order.id));
        if (left <= 0)
          throw new ConflictException('Ce code a déjà servi à tout son monde.');
        if (mine > left)
          throw new ConflictException(
            `Il ne reste que ${left} place${left > 1 ? 's' : ''} ${promo.oneFree ? `offerte${left > 1 ? 's' : ''} ` : ''}avec ce code. Prenez-en moins pour en profiter.`,
          );
      }
    }
    for (const s of next)
      if (s.off !== s.discountXof)
        await tx
          .update(orderSeats)
          .set({ priceXof: s.full - s.off, discountXof: s.off })
          .where(eq(orderSeats.id, s.id));
    const subtotal = next.reduce((n, s) => n + s.full - s.off, 0);
    const fee = subtotal ? feeXof : 0;
    await tx
      .update(orders)
      .set({
        promoId: promo?.id ?? null,
        feeXof: fee,
        commissionXof: commissionOf(subtotal, order.commissionBp),
        totalXof: subtotal + fee + order.insuranceXof,
      })
      .where(eq(orders.id, order.id));
    await reinsure(tx, order.id);
  });
}

/** Le verrou fait passer les acheteurs un par un : la limite tient même s'ils arrivent ensemble. */
async function find(tx: Tx, eventId: string, code: string) {
  if (!(await allowedFor(tx, eventId))) throw new NotFoundException(UNKNOWN);
  const [promo] = await tx
    .select()
    .from(promos)
    .where(and(eq(promos.eventId, eventId), eq(promos.code, code)))
    .for('update');
  if (!promo?.active) throw new NotFoundException(UNKNOWN);
  if (promo.endsAt && promo.endsAt <= new Date())
    throw new BadRequestException('Ce code n’est plus valable.');
  return promo;
}

/** Paiement arrivé après la réservation : le tarif du code est-il encore disponible ? */
export async function promoHolds(tx: Tx, order: Order) {
  if (!order.promoId || order.expiresAt > new Date()) return true;
  const [promo] = await tx
    .select()
    .from(promos)
    .where(eq(promos.id, order.promoId))
    .for('update');
  if (promo.maxSeats === null) return true;
  const mine = await tx.$count(
    orderSeats,
    and(eq(orderSeats.orderId, order.id), gt(orderSeats.discountXof, 0)),
  );
  return (await used(tx, promo.id, order.id)) + mine <= promo.maxSeats;
}

/** Le code affiché à l'acheteur. */
export async function promoCode(db: Database, order: Order) {
  if (!order.promoId) return null;
  const [promo] = await db
    .select({ code: promos.code })
    .from(promos)
    .where(eq(promos.id, order.promoId));
  return promo.code;
}

/** Un code peut-il servir en ce moment pour cet événement ? Le champ ne s'affiche que dans ce cas. */
export async function hasPromos(db: Database, eventId: string) {
  const [one] = await db
    .select({ id: promos.id })
    .from(promos)
    .where(and(eq(promos.eventId, eventId), eq(promos.active, true)))
    .limit(1);
  return !!one && (await allowedFor(db, eventId));
}

/** Catégories connues de l'événement, pour refuser une faute de frappe. */
export const categoriesOf = async (db: Database, eventId: string) =>
  (
    await db
      .select({ name: ticketTypes.name })
      .from(ticketTypes)
      .where(eq(ticketTypes.eventId, eventId))
      .orderBy(ticketTypes.position)
  ).map((t) => t.name);
