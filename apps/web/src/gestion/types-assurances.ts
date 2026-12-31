/** Un cas remboursé à 100 %, et le justificatif demandé. */
export interface Cas {
  code: string;
  label: string;
  proof: string;
}
export interface ReglesAssurance {
  on: boolean;
  answerHours: number;
  keepDays: number;
}
/** Tout ce que 8Tickets garde pour une compagnie, et ce qu'elle doit. */
export interface Comptes {
  policies: number;
  premiumsXof: number;
  commissionXof: number;
  resoldXof: number;
  recoveredXof: number;
  depositsXof: number;
  payoutsXof: number;
  claimsXof: number;
  refundedXof: number;
  keptXof: number;
  dueXof: number;
}
/** L'accord entre 8Tickets et la compagnie. */
export interface Accord {
  id: string;
  name: string;
  email: string;
  commissionPercent: number;
  maxPercent: number;
  resalePercent: number;
  organizerPercent: number;
}
interface Offre {
  ratePercent: number;
  minPriceXof: number;
  cases: Cas[];
  closeHours: number;
  /** Vide tant qu'elle n'a pas enregistré son offre : rien ne se vend. */
  offerAt: string | null;
}
export interface Compagnie extends Accord, Offre {
  createdAt: string;
  paused: boolean;
  joined: boolean;
  linkUntil: string | null;
  accounts: Comptes;
  open: number;
  late: number;
}
export interface Assurances {
  rules: ReglesAssurance;
  list: Compagnie[];
  /** Après un envoi : l'e-mail est parti ou non ; `null` s'il n'y avait rien à envoyer. */
  sent?: boolean | null;
}
export interface MonOffre extends Accord, Offre {
  events: string[];
  choices: { id: string; title: string; startsAt: string }[];
  usual: Cas[];
  open: boolean;
}
export interface Mouvement {
  id: string;
  kind: 'payout' | 'deposit';
  amountXof: number;
  method: string;
  reference: string | null;
  paidOn: string;
  cancelledAt: string | null;
}
export interface Argent {
  id: string;
  name: string;
  accounts: Comptes;
  moves: Mouvement[];
}
export interface TotauxDemandes {
  open: number;
  late: number;
  accepted: number;
  refused: number;
  monthXof: number;
}
export interface AccueilAssurance {
  accounts: Comptes;
  totals: TotauxDemandes;
  ready: boolean;
  paused: boolean;
  open: boolean;
  events: { id: string; title: string; startsAt: string; policies: number; premiumsXof: number; coverXof: number; claims: number }[];
}
export interface Demande {
  id: string;
  status: 'sent' | 'accepted' | 'refused' | 'closed';
  cause: string;
  name: string;
  note: string | null;
  reason: string | null;
  hasFile: boolean;
  fileType: string;
  late: boolean;
  askedAt: string;
  dueAt: string;
  changedAt: string;
  refundedAt: string | null;
  priceXof: number;
  premiumXof: number;
  place: string;
  category: string;
  phone: string | null;
  email: string | null;
  event: string;
  startsAt: string;
  eventCancelled: boolean;
  resale: 'requested' | 'listed' | 'refused' | 'withdrawn' | 'closed' | 'sold' | null;
  backXof: number | null;
  resaleReason: string | null;
  canResell: boolean;
  wouldXof: number;
}
export interface Demandes {
  list: Demande[];
  totals: TotauxDemandes;
}
export interface BilletsAssures {
  list: {
    id: string;
    event: string;
    startsAt: string;
    paidAt: string;
    place: string;
    category: string;
    priceXof: number;
    premiumXof: number;
    commissionXof: number;
    email: string | null;
    claim: 'sent' | 'accepted' | null;
    cancelled: boolean;
  }[];
  page: number;
  pages: number;
  total: number;
}
/** L'interrupteur d'un événement. */
export interface AssuranceEvenement {
  on: boolean;
  general: boolean;
  sold: number;
  asked: number;
}
