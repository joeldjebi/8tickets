import { eq } from 'drizzle-orm';
import type { Database, Tx } from '../db/db.module.js';
import { settings } from '../db/schema.js';

/** `free` : aucune place gardée. `reserved` : places gardées jusqu'à la date limite. */
export type Mode = 'free' | 'reserved';
/** Pourquoi un paiement en plusieurs fois s'arrête avant la fin. */
export type Cause = 'cancelled' | 'postponed' | 'soldout' | 'late' | 'quit';
/** Qui supporte les frais du prestataire de paiement. */
export type Payer = 'client' | 'organizer' | 'platform';

export interface Refund {
  /** Part des versements rendue au client. */
  percent: number;
  /** `client` : les frais sont retirés de ce qu'il récupère. */
  fees: Payer;
}

/** Tout ce que le super admin décide. Les pourcentages vont de 0 à 100. */
export interface Rules {
  allowed: boolean;
  /** Prix minimum d'un billet pour y avoir droit. */
  minPriceXof: number;
  firstPercent: number;
  /** Nombre de versements au plus, le premier compris. */
  maxPayments: number;
  minPaymentXof: number;
  /** Tout doit être payé tant de jours avant l'événement. */
  deadlineDays: number;
  /** Il faut au moins tant de jours pour payer, sinon ce n'est pas proposé. */
  minDays: number;
  /** Part d'une catégorie qui peut être gardée par des paiements en cours. */
  reservePercent: number;
  /** Minutes pendant lesquelles les places sont retenues pour le dernier versement. */
  holdMinutes: number;
  /** Alertes de stock : à partir de quel pourcentage restant, et tous les combien. */
  alertFrom: number;
  alertStep: number;
  /** Sous ce pourcentage, l'alerte part tout de suite. */
  alertUrgent: number;
  alertsPerDay: number;
  /** Rappels, en jours avant la date limite. */
  reminders: number[];
  /** Frais du prestataire de paiement sur chaque versement. */
  feePercent: number;
  refunds: Record<Cause, Refund>;
}

/** Tant que le super admin n'a rien choisi : interdit, avec des valeurs prêtes à servir. */
export const DEFAULT_RULES: Rules = {
  allowed: false,
  minPriceXof: 10_000,
  firstPercent: 30,
  maxPayments: 4,
  minPaymentXof: 1000,
  deadlineDays: 7,
  minDays: 3,
  reservePercent: 30,
  holdMinutes: 15,
  alertFrom: 50,
  alertStep: 5,
  alertUrgent: 10,
  alertsPerDay: 1,
  reminders: [7, 3, 1],
  // Inconnu tant que FineoPay ne l'a pas donné : le super admin l'écrit.
  feePercent: 0,
  refunds: {
    cancelled: { percent: 100, fees: 'organizer' },
    postponed: { percent: 100, fees: 'organizer' },
    soldout: { percent: 100, fees: 'platform' },
    late: { percent: 100, fees: 'client' },
    quit: { percent: 100, fees: 'client' },
  },
};

const KEY = 'instalments';
export async function defaultRules(db: Database | Tx): Promise<Rules> {
  const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
  return { ...DEFAULT_RULES, ...(row?.data as Partial<Rules> | undefined) };
}
export async function setDefaultRules(db: Database | Tx, rules: Rules) {
  const set = { enabled: rules.allowed, data: rules };
  await db
    .insert(settings)
    .values({ key: KEY, ...set })
    .onConflictDoUpdate({ target: settings.key, set });
}
export const rulesOf = async (
  db: Database | Tx,
  event: { instalmentRules: Rules | null },
) => event.instalmentRules ?? (await defaultRules(db));

const DAY = 86_400_000;
export const deadlineOf = (rules: Rules, startsAt: Date) =>
  new Date(startsAt.getTime() - rules.deadlineDays * DAY);
export const daysUntil = (d: Date) => (d.getTime() - Date.now()) / DAY;

const share = (xof: number, percent: number) =>
  Math.round((xof * percent) / 100);

/** Premier versement, arrondi aux 5 francs du dessus, sauf si l'arrondi ne laisse plus rien à verser. */
export function firstOf(rules: Rules, totalXof: number) {
  const exact = (totalXof * rules.firstPercent) / 100;
  const least = (xof: number) =>
    Math.min(totalXof, Math.max(xof, rules.minPaymentXof));
  const rounded = least(Math.ceil(exact / 5) * 5);
  return totalXof - rounded < Math.max(1, rules.minPaymentXof)
    ? least(Math.ceil(exact))
    : rounded;
}

/** Ce qui revient au client sur un versement, et les frais à compter. */
export function backOf(rules: Rules, cause: Cause, amountXof: number) {
  const { percent, fees } = rules.refunds[cause];
  const feeXof = share(amountXof, rules.feePercent);
  return {
    refundXof: Math.max(
      0,
      share(amountXof, percent) - (fees === 'client' ? feeXof : 0),
    ),
    feeXof,
  };
}

/** Le moins qu'on puisse verser maintenant. Le dernier versement solde tout. */
export const leastOf = (rules: Rules, leftXof: number, paymentsLeft: number) =>
  paymentsLeft <= 1 ? leftXof : Math.min(leftXof, rules.minPaymentXof);

/** Palier de stock atteint : 23 % restants par pas de 5 donne 25. Au-dessus du départ : 100. */
export const levelOf = (rules: Rules, percent: number) =>
  percent > rules.alertFrom
    ? 100
    : Math.min(
        rules.alertFrom,
        Math.ceil(percent / rules.alertStep) * rules.alertStep,
      );

const PAYERS: Record<Payer, string> = {
  client: 'moins les frais',
  organizer: 'frais pour l’organisateur',
  platform: 'frais pour 8Tickets',
};
const pc = (n: number) => `${n} %`.replace('.', ',');
/** Pour l'historique : chaque règle en clair. */
export function describe(r: Rules): [string, string][] {
  const back = (c: Cause) =>
    `${pc(r.refunds[c].percent)}, ${PAYERS[r.refunds[c].fees]}`;
  return [
    ['Paiement en plusieurs fois', r.allowed ? 'Autorisé' : 'Interdit'],
    ['Plusieurs fois : prix minimum', `${r.minPriceXof} F`],
    ['Premier versement', pc(r.firstPercent)],
    ['Nombre de versements', `${r.maxPayments} au plus`],
    ['Versement minimum', `${r.minPaymentXof} F`],
    ['Date limite', `${r.deadlineDays} jours avant`],
    ['Délai minimum pour payer', `${r.minDays} jours`],
    ['Places gardées', `${pc(r.reservePercent)} de la catégorie`],
    ['Places retenues au dernier versement', `${r.holdMinutes} minutes`],
    [
      'Alertes de places',
      `dès ${pc(r.alertFrom)}, tous les ${pc(r.alertStep)}, urgent sous ${pc(r.alertUrgent)}, ${r.alertsPerDay} par jour`,
    ],
    ['Rappels', `${r.reminders.join(', ')} jours avant la date limite`],
    ['Frais de paiement', pc(r.feePercent)],
    ['Rendu si annulé', back('cancelled')],
    ['Rendu si reporté', back('postponed')],
    ['Rendu si plus de places', back('soldout')],
    ['Rendu si date limite passée', back('late')],
    ['Rendu si le client arrête', back('quit')],
  ];
}
