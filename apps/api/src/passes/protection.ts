import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import { events, settings } from '../db/schema.js';

const KEY = 'ticket_security';
export interface Protection {
  /** Billets renforcés par défaut. */
  secured: boolean;
  /** Heures entre l'apparition du QR code et l'ouverture des portes. */
  revealHours: number;
}

/** Réglage général du super admin. */
export async function defaultProtection(
  db: Database | Tx,
): Promise<Protection> {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return { secured: row?.enabled ?? true, revealHours: row?.value ?? 6 };
}

export async function setDefaultProtection(
  db: Database | Tx,
  { secured, revealHours }: Protection,
) {
  const before = await defaultProtection(db);
  const set = { enabled: secured, value: revealHours };
  await db
    .insert(settings)
    .values({ key: KEY, ...set })
    .onConflictDoUpdate({ target: settings.key, set });
  // Les événements qui suivent ce réglage changent avec lui : leurs clients seront prévenus.
  if (before.secured !== secured)
    await db
      .update(events)
      .set({ protectionAt: new Date() })
      .where(and(isNull(events.secured), gt(events.startsAt, new Date())));
  return defaultProtection(db);
}

/** Ce qui vaut pour un événement. */
export async function protectionOf(
  db: Database | Tx,
  event: {
    secured: boolean | null;
    revealHours: number | null;
    doorsAt: Date;
  },
) {
  const general = await defaultProtection(db);
  const hours = event.revealHours ?? general.revealHours;
  return {
    secured: event.secured ?? general.secured,
    revealAt: new Date(event.doorsAt.getTime() - hours * 3_600_000),
  };
}
