import { eq } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import { settings } from '../db/schema.js';

/** Annonce automatique des nouveaux événements. Tout se règle chez le super admin. */
export interface AnnounceRules {
  enabled: boolean;
  /** Heures permises, heure d'Abidjan : de `fromHour` à `toHour` non compris. */
  fromHour: number;
  toHour: number;
  /** Attente après une validation : les événements validés ensemble partent ensemble. */
  waitMinutes: number;
  perDay: number;
}
export const DEFAULT_ANNOUNCE: AnnounceRules = {
  enabled: true,
  fromHour: 9,
  toHour: 20,
  waitMinutes: 15,
  perDay: 1,
};
const KEY = 'new_events';

export async function announceRules(db: Database | Tx): Promise<AnnounceRules> {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return {
    ...DEFAULT_ANNOUNCE,
    ...(row?.data as Partial<AnnounceRules> | undefined),
  };
}
export async function setAnnounceRules(
  db: Database | Tx,
  rules: AnnounceRules,
) {
  const set = { enabled: rules.enabled, data: rules };
  await db
    .insert(settings)
    .values({ key: KEY, ...set })
    .onConflictDoUpdate({ target: settings.key, set });
}
export const describe = (r: AnnounceRules): [string, string][] => [
  ['Annonce des nouveaux événements', r.enabled ? 'Active' : 'Coupée'],
  ['Annonces : heures', `de ${r.fromHour} h à ${r.toHour} h`],
  ['Annonces : attente', `${r.waitMinutes} min`],
  ['Annonces par jour', `${r.perDay} au plus`],
];

/** Entrée dans la file à la mise en ligne. Déjà annoncé, ou non voulu : vide. */
export const announceAt = async (
  db: Database | Tx,
  event: { announcedAt: Date | null },
  notify: boolean,
) =>
  notify && !event.announcedAt && (await announceRules(db)).enabled
    ? new Date()
    : null;

/** Abidjan vit à l'heure UTC. */
const at = (d: Date, hour: number, days = 0) =>
  new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, hour),
  );
export const today = (now: Date) => at(now, 0);

/** Heure du prochain envoi, pour une file commencée à `since` et `sent` annonces déjà parties aujourd'hui. */
export function nextAt(r: AnnounceRules, since: Date, sent: number, now: Date) {
  let t = new Date(
    Math.max(now.getTime(), since.getTime() + r.waitMinutes * 60_000),
  );
  if (sent >= r.perDay && t < at(now, 0, 1)) t = at(now, r.fromHour, 1);
  if (t < at(t, r.fromHour)) return at(t, r.fromHour);
  return t >= at(t, r.toHour) ? at(t, r.fromHour, 1) : t;
}
