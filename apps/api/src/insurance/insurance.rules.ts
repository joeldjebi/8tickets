import { eq } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import { settings } from '../db/schema.js';

/**
 * `sent` : la compagnie n'a pas encore répondu. `accepted` : remboursé, le billet est à elle.
 * `closed` : arrêtée sans réponse (billet utilisé, événement annulé).
 */
export type ClaimStatus =
  'sent' | 'accepted' | 'refused' | 'cancelled' | 'closed';

/** Un cas remboursé à 100 %, et le justificatif demandé. */
export interface Cover {
  code: string;
  label: string;
  proof: string;
}
/** Proposés à une nouvelle compagnie ; elle coupe, change et ajoute ce qu'elle veut. */
export const CASES: Cover[] = [
  {
    code: 'maladie',
    label: 'Maladie ou blessure',
    proof: 'Certificat médical',
  },
  { code: 'accident', label: 'Accident', proof: 'Constat ou certificat' },
  { code: 'deces', label: 'Décès d’un proche', proof: 'Acte de décès' },
  {
    code: 'vol',
    label: 'Vol annulé',
    proof: 'Attestation de la compagnie aérienne',
  },
];

/** Ce que le super admin règle pour toutes les compagnies. */
export interface InsuranceRules {
  /** Éteinte, aucune assurance n'est vendue nulle part. Les billets déjà assurés le restent. */
  on: boolean;
  /** Temps laissé à la compagnie pour répondre. */
  answerHours: number;
  /** Jours avant d'effacer un justificatif, après la réponse. */
  keepDays: number;
}
export const DEFAULT_INSURANCE: InsuranceRules = {
  on: false,
  answerHours: 48,
  keepDays: 30,
};
const KEY = 'insurance';
export async function insuranceRules(
  db: Database | Tx,
): Promise<InsuranceRules> {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return {
    ...DEFAULT_INSURANCE,
    ...(row?.data as Partial<InsuranceRules> | undefined),
  };
}
export async function setInsuranceRules(
  db: Database | Tx,
  rules: InsuranceRules,
) {
  const set = { enabled: rules.on, data: rules };
  await db
    .insert(settings)
    .values({ key: KEY, ...set })
    .onConflictDoUpdate({ target: settings.key, set });
}

const FULL = 10_000;
/** Ce que paie le client pour une place, et la part de 8Tickets dedans. */
export function premiumOf(
  { rateBp, commissionBp }: { rateBp: number; commissionBp: number },
  priceXof: number,
) {
  const premiumXof = Math.ceil((priceXof * rateBp) / FULL);
  return {
    premiumXof,
    commissionXof: Math.floor((premiumXof * commissionBp) / FULL),
  };
}
/** Billet remboursé puis revendu au même prix : la compagnie garde ce qui reste. */
export function resaleOf(
  { resaleBp, organizerBp }: { resaleBp: number; organizerBp: number },
  priceXof: number,
) {
  const platformXof = Math.floor((priceXof * resaleBp) / FULL);
  const organizerXof = Math.floor((priceXof * organizerBp) / FULL);
  return {
    platformXof,
    organizerXof,
    backXof: priceXof - platformXof - organizerXof,
  };
}
export const lastAskOf = (closeHours: number, startsAt: Date) =>
  new Date(startsAt.getTime() - closeHours * 3_600_000);

/** Pour l'historique : chaque règle en clair. */
export const describeInsurance = (r: InsuranceRules): [string, string][] => [
  ['Assurance des billets', r.on ? 'Ouverte' : 'Fermée'],
  ['Assurance : réponse', `sous ${r.answerHours} h`],
  ['Assurance : justificatifs', `effacés après ${r.keepDays} jours`],
];
