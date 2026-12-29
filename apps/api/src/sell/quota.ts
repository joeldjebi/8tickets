import { ConflictException } from '@nestjs/common';
import { and, count, eq, exists, inArray, or, sql } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import {
  type events,
  guestPasses,
  orders,
  orderSeats,
  settings,
} from '../db/schema.js';

/** Réglage où le super admin range le plafond général. */
const KEY = 'free_max';
/** Tant que le super admin n'a rien choisi. */
export const DEFAULT_FREE = 100;

/** Billets sans commission permis par événement : invitations et billets papier réunis. */
export async function defaultFree(db: Database | Tx) {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return row?.value ?? DEFAULT_FREE;
}

export async function setDefaultFree(db: Database | Tx, value: number) {
  await db
    .insert(settings)
    .values({ key: KEY, enabled: true, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
}

/** Billets sans commission encore valables, par événement. Un billet annulé rend sa part. */
export async function freeUsed(db: Database | Tx, ids: string[]) {
  if (!ids.length) return new Map<string, number>();
  const rows = await db
    .select({ id: orderSeats.eventId, n: count() })
    .from(orderSeats)
    .innerJoin(orders, eq(orders.id, orderSeats.orderId))
    .where(
      and(
        inArray(orderSeats.eventId, ids),
        eq(orderSeats.active, true),
        or(
          eq(orders.status, 'paper'),
          exists(
            db
              .select({ id: guestPasses.id })
              .from(guestPasses)
              .where(eq(guestPasses.orderId, orders.id)),
          ),
        ),
      ),
    )
    .groupBy(orderSeats.eventId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Refuse `adding` billets de plus s'ils dépassent le plafond. À appeler dans la transaction qui les crée. */
export async function checkFree(
  tx: Tx,
  event: Pick<typeof events.$inferSelect, 'id' | 'freeMax'>,
  adding: number,
) {
  // Un envoi à la fois par événement : deux demandes simultanées ne passent pas ensemble.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`free:${event.id}`}))`,
  );
  const max = event.freeMax ?? (await defaultFree(tx));
  const used = (await freeUsed(tx, [event.id])).get(event.id) ?? 0;
  if (used + adding <= max) return;
  const left = Math.max(0, max - used);
  throw new ConflictException(
    `${left ? `Il vous reste ${left} billet${left > 1 ? 's' : ''} sans commission` : 'Vous n’avez plus de billet sans commission'} pour cet événement (${max} au plus, invitations et papier réunis). Écrivez à 8Tickets pour en avoir davantage.`,
  );
}
