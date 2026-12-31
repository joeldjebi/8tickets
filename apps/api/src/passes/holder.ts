import { NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import { orders, orderSeats, passes } from '../db/schema.js';
import { masked } from './masked.js';

type Seat = typeof orderSeats.$inferSelect;
export interface Holder {
  order: typeof orders.$inferSelect;
  /** Billet reçu de quelqu'un ; vide pour l'acheteur. */
  pass: typeof passes.$inferSelect | null;
}

/** À qui appartient ce lien : à un acheteur, ou à quelqu'un qui a reçu un billet. */
export async function holderOf(
  db: Database | Tx,
  token: string,
): Promise<Holder> {
  // Le billet d'abord : après une revente, la commande et le billet ont le même lien.
  const [row] = await db
    .select({ order: orders, pass: passes })
    .from(passes)
    .innerJoin(orderSeats, eq(orderSeats.id, passes.seatId))
    .innerJoin(orders, eq(orders.id, orderSeats.orderId))
    .where(and(eq(passes.token, token), isNull(passes.cancelledAt)));
  if (row) return row;
  const [order] = await db.select().from(orders).where(eq(orders.token, token));
  if (!order) throw new NotFoundException('Commande introuvable.');
  return { order, pass: null };
}
export const emailOf = ({ order, pass }: Holder) =>
  pass ? pass.email : order.email;
export const deviceOf = ({ order, pass }: Holder) =>
  pass ? pass.deviceKey : order.deviceKey;
/** Qui a envoyé ce billet, masqué. Vide sans e-mail connu, `null` pour un acheteur. */
export async function senderOf(db: Database | Tx, { order, pass }: Holder) {
  // Acheté en revente : c'est un achat, pas un cadeau.
  if (!pass || pass.resaleId) return null;
  const [from] = pass.fromPassId
    ? await db
        .select({ email: passes.email })
        .from(passes)
        .where(eq(passes.id, pass.fromPassId))
    : [order];
  return from?.email ? masked(from.email) : '';
}
/** Le porteur a-t-il encore ce billet, ou l'a-t-il envoyé ? */
export const owns = ({ order, pass }: Holder, seat: Seat) =>
  seat.orderId === order.id &&
  seat.passId === (pass?.id ?? null) &&
  // Remboursé par l'assurance : il n'est plus à lui.
  !seat.claimedAt;

/** Les places de ce lien, avec ce que sont devenues celles qu'il a envoyées. */
export async function seatsOf(db: Database | Tx, holder: Holder) {
  const { order, pass } = holder;
  const seats = await db
    .select()
    .from(orderSeats)
    .where(
      pass ? eq(orderSeats.id, pass.seatId) : eq(orderSeats.orderId, order.id),
    )
    .orderBy(asc(orderSeats.seat));
  const gone = seats.filter((s) => !owns(holder, s));
  const sent = gone.length
    ? await db
        .select()
        .from(passes)
        .where(
          and(
            inArray(
              passes.seatId,
              gone.map((s) => s.id),
            ),
            pass ? eq(passes.fromPassId, pass.id) : isNull(passes.fromPassId),
            isNull(passes.cancelledAt),
          ),
        )
    : [];
  return seats.map((seat) => {
    const to = sent.find((p) => p.seatId === seat.id);
    return {
      seat,
      /** Envoyé : à qui, et s'il est encore temps de le reprendre. */
      sent: owns(holder, seat)
        ? null
        : {
            // Le vendeur n'a pas à connaître celui qui a acheté son billet.
            to: to && !to.resaleId ? masked(to.email) : '',
            canTakeBack:
              !!to && !to.resaleId && !to.deviceKey && seat.passId === to.id,
          },
    };
  });
}

/** Attache un porteur à une clé, si son téléphone est toujours `from`. */
export const bind = (
  db: Database,
  { order, pass }: Holder,
  key: string,
  from: string | null,
) =>
  db.transaction(async (tx) => {
    // Les places d'abord, comme pour un envoi : pas de blocage croisé.
    const seats = await tx
      .select({ id: orderSeats.id, passId: orderSeats.passId })
      .from(orderSeats)
      .where(eq(orderSeats.orderId, order.id))
      .orderBy(asc(orderSeats.id))
      .for('update');
    const table = pass ? passes : orders;
    const same = from ? eq(table.deviceKey, from) : isNull(table.deviceKey);
    const done = pass
      ? await tx
          .update(passes)
          .set({ deviceKey: key })
          .where(and(eq(passes.id, pass.id), isNull(passes.cancelledAt), same))
          .returning({ id: passes.id })
      : await tx
          .update(orders)
          .set({ deviceKey: key })
          .where(and(eq(orders.id, order.id), same))
          .returning({ id: orders.id });
    const mine = seats.filter((s) => s.passId === (pass?.id ?? null));
    if (done.length && mine.length)
      await tx
        .update(orderSeats)
        .set({ holderAt: new Date() })
        .where(
          inArray(
            orderSeats.id,
            mine.map((s) => s.id),
          ),
        );
    return done.length > 0;
  });
