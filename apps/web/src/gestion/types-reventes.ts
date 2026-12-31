/** Règles de la revente, au choix du super admin. */
export interface ReglesRevente {
  on: boolean;
  manual: boolean;
  soldOutOnly: boolean;
  markupPercent: number;
  feePercent: number;
  organizerPercent: number;
  closeHours: number;
}
export type EtatRevente = 'requested' | 'listed' | 'refused' | 'withdrawn' | 'closed' | 'sold';
export interface Revente {
  id: string;
  status: EtatRevente;
  reason: string | null;
  priceXof: number;
  markupXof: number;
  totalXof: number;
  feeXof: number;
  backXof: number;
  organizerXof: number;
  askedAt: string;
  changedAt: string;
  refundedAt: string | null;
  place: string;
  category: string;
  /** Remis en vente par cette compagnie, après remboursement du client : même prix, sans supplément. */
  insurer: string | null;
  phone: string | null;
  email: string | null;
  eventId: string;
  event: string;
  startsAt: string;
  /** Quelqu'un est en train de payer. */
  buying: boolean;
}
export interface Reventes {
  rules: ReglesRevente;
  totals: { requested: number; listed: number; sold: number; earnedXof: number; toPayXof: number };
  list: Revente[];
}
/** Ce que voit la page d'un événement. */
export interface ReventeEvenement {
  /** L'organisateur peut l'ouvrir. */
  allowed: boolean;
  /** Ouverte en général par le super admin. */
  general: boolean;
  on: boolean;
  markupPercent: number;
  organizerPercent: number;
  closeHours: number;
  soldOutOnly: boolean;
  requested: number;
  listed: number;
  sold: number;
  organizerXof?: number;
}
