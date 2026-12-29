/** Paiement en plusieurs fois : les mêmes noms que côté serveur. */
export type Mode = 'free' | 'reserved';
export type Cause = 'cancelled' | 'postponed' | 'soldout' | 'late' | 'quit';
export type Payeur = 'client' | 'organizer' | 'platform';
export interface Regles {
  allowed: boolean;
  minPriceXof: number;
  firstPercent: number;
  maxPayments: number;
  minPaymentXof: number;
  deadlineDays: number;
  minDays: number;
  reservePercent: number;
  holdMinutes: number;
  alertFrom: number;
  alertStep: number;
  alertUrgent: number;
  alertsPerDay: number;
  reminders: number[];
  feePercent: number;
  refunds: Record<Cause, { percent: number; fees: Payeur }>;
}
export interface Versement {
  id: string;
  eventId: string;
  event: string;
  organization: string;
  phone: string | null;
  email: string | null;
  mode: Mode;
  closedAs: Cause | null;
  status: string;
  /** Absents pour un assistant. */
  paidXof?: number;
  totalXof?: number;
  deadline: string;
  startedAt: string;
  postponed: boolean;
  payments: number;
  maxPayments: number;
  places: string;
}
export interface Suivi {
  totals: { running: number; finished: number; stopped: number; heldXof?: number; leftXof?: number };
  list: Versement[];
}
export type TranchesGenerales = Suivi & { rules: Regles };
export type TranchesEvenement = Suivi & {
  rules: Regles;
  /** Vrai : règles propres à cet événement. */
  own: boolean;
  deadline: string;
  categories: { name: string; priceXof: number; mode: Mode | null; possible: boolean }[];
};
export const MODES: Record<Mode, string> = { free: 'Sans place gardée', reserved: 'Avec place gardée' };
export const CAUSES: Record<Cause, string> = { cancelled: 'événement annulé', postponed: 'événement reporté', soldout: 'plus de places', late: 'date limite passée', quit: 'arrêté par le client' };
