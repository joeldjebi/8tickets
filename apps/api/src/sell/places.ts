import { and, eq } from 'drizzle-orm';
import type { Tx } from '../db/db.module.js';
import { orderSeats } from '../db/schema.js';
import { type Plan, placesOf } from '../halls/plan.js';

/** Places déjà prises, y compris celles d'une commande en cours. */
export const busyOf = async (tx: Tx, eventId: string) =>
  new Set(
    (
      await tx
        .select({ seat: orderSeats.seat })
        .from(orderSeats)
        .where(
          and(eq(orderSeats.eventId, eventId), eq(orderSeats.active, true)),
        )
    ).map((s) => s.seat),
  );

/**
 * Prend `count` places parmi `free`, côte à côte si c'est possible, dans l'ordre du plan.
 * Les retire de `free`. `null` s'il n'en reste pas assez.
 */
export function pick(
  plan: Plan,
  free: Set<string>,
  count: number,
  block?: string,
) {
  const open = placesOf(plan).filter(
    (p) => free.has(p.id) && (!block || p.block === block),
  );
  if (open.length < count) return null;
  let run: typeof open = [];
  for (const p of open) {
    const last = run.at(-1);
    run =
      last && last.block === p.block && last.row === p.row && last.n + 1 === p.n
        ? [...run, p]
        : [p];
    if (run.length === count) break;
  }
  const chosen = (run.length === count ? run : open.slice(0, count)).map(
    (p) => p.id,
  );
  chosen.forEach((id) => free.delete(id));
  return chosen;
}
