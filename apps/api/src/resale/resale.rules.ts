import { eq } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import { settings } from '../db/schema.js';

/**
 * `requested` : le super admin n'a pas encore répondu. `listed` : en vente.
 * `closed` : arrêtée sans acheteur (trop tard, billet utilisé, événement annulé).
 */
export type ResaleStatus =
  'requested' | 'listed' | 'refused' | 'withdrawn' | 'closed' | 'sold';

/** Tout ce que le super admin décide. Les pourcentages vont de 0 à 100. */
export interface ResaleRules {
  /** Éteint, aucune revente nulle part, quel que soit le réglage des événements. */
  on: boolean;
  /** Chaque revente attend l'accord du super admin. */
  manual: boolean;
  /** Seulement quand la catégorie est complète : les places neuves partent d'abord. */
  soldOutOnly: boolean;
  /** Ajouté au prix pour le nouvel acheteur. */
  markupPercent: number;
  /** Frais de l'opérateur, retirés de ce que reçoit le vendeur. */
  feePercent: number;
  /** Part des frais de revente donnée à l'organisateur. */
  organizerPercent: number;
  /** Fin des reventes, en heures avant l'événement. */
  closeHours: number;
}
export const DEFAULT_RESALE: ResaleRules = {
  on: false,
  manual: true,
  soldOutOnly: true,
  markupPercent: 10,
  // Inconnu tant que FineoPay ne l'a pas donné : le super admin l'écrit.
  feePercent: 0,
  organizerPercent: 0,
  closeHours: 3,
};

const KEY = 'resale';
export async function resaleRules(db: Database | Tx): Promise<ResaleRules> {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return {
    ...DEFAULT_RESALE,
    ...(row?.data as Partial<ResaleRules> | undefined),
  };
}
export async function setResaleRules(db: Database | Tx, rules: ResaleRules) {
  const set = { enabled: rules.on, data: rules };
  await db
    .insert(settings)
    .values({ key: KEY, ...set })
    .onConflictDoUpdate({ target: settings.key, set });
}

/** Les sommes d'une revente : l'acheteur paie le prix et les frais, le vendeur reçoit le prix moins l'opérateur. */
export function amountsOf(rules: ResaleRules, priceXof: number) {
  const markupXof = Math.ceil((priceXof * rules.markupPercent) / 100);
  const feeXof = Math.min(
    priceXof,
    Math.ceil((priceXof * rules.feePercent) / 100),
  );
  return {
    priceXof,
    markupXof,
    feeXof,
    backXof: priceXof - feeXof,
    organizerXof: Math.floor((markupXof * rules.organizerPercent) / 100),
  };
}
export const closingOf = (rules: ResaleRules, startsAt: Date) =>
  new Date(startsAt.getTime() - rules.closeHours * 3_600_000);

const pc = (n: number) => `${n} %`.replace('.', ',');
/** Pour l'historique : chaque règle en clair. */
export const describeResale = (r: ResaleRules): [string, string][] => [
  ['Revente de billets', r.on ? 'Ouverte' : 'Fermée'],
  ['Revente : accord', r.manual ? 'Un par un' : 'Automatique'],
  ['Revente : quand', r.soldOutOnly ? 'Catégorie complète' : 'À tout moment'],
  ['Revente : frais ajoutés', pc(r.markupPercent)],
  ['Revente : frais de l’opérateur', pc(r.feePercent)],
  ['Revente : part de l’organisateur', pc(r.organizerPercent)],
  ['Revente : fin', `${r.closeHours} h avant l’événement`],
];
