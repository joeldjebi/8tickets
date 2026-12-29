import { eq, inArray } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import { organizations, settings } from '../db/schema.js';

/** Réglage où le super admin range le taux par défaut. */
const KEY = 'commission_bp';

/** Points de base : 100 = 1 %, 10 000 = 100 %. Les décimales (2,5 %) deviennent 250. */
export const MAX_BP = 10_000;

/** Taux par défaut de 8Tickets ; 0 tant que le super admin n'a rien choisi. */
export async function defaultBp(db: Database | Tx) {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return row?.value ?? 0;
}

/**
 * Taux suivi par les événements sans taux propre, structure par structure :
 * celui de l'organisateur s'il en a un, sinon le taux par défaut.
 */
export async function ratesOf(db: Database | Tx, organizationIds: string[]) {
  const [general, rows] = await Promise.all([
    defaultBp(db),
    organizationIds.length
      ? db
          .select({ id: organizations.id, bp: organizations.commissionBp })
          .from(organizations)
          .where(inArray(organizations.id, organizationIds))
      : [],
  ]);
  return (organizationId: string) => {
    const own = rows.find((g) => g.id === organizationId)?.bp ?? null;
    return { bp: own ?? general, own: own !== null };
  };
}

export async function setDefaultBp(db: Database | Tx, bp: number) {
  await db
    .insert(settings)
    .values({ key: KEY, enabled: true, value: bp })
    .onConflictDoUpdate({ target: settings.key, set: { value: bp } });
}

/** Part de 8Tickets sur le prix des billets, en francs entiers, arrondie au franc le plus proche. */
export const commissionOf = (ticketsXof: number, bp: number) =>
  Math.round((ticketsXof * bp) / MAX_BP);

/** « 2,5 » (pourcentage) → 250 points de base. */
export const toBp = (percent: number) => Math.round(percent * 100);
export const toPercent = (bp: number) => bp / 100;
