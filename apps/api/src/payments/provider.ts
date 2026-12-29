export const METHODS = {
  orange: 'Orange Money',
  mtn: 'MTN MoMo',
  moov: 'Moov Money',
  wave: 'Wave',
  card: 'Carte bancaire',
} as const;
export type Method = keyof typeof METHODS;

export interface Checkout {
  /** Notre référence, que le prestataire renvoie avec la transaction. */
  ref: string;
  amountXof: number;
  title: string;
  method: Method;
  /** Unique pour ce paiement : elle se termine par `ref`. */
  returnUrl: string;
  callbackUrl: string;
}
export interface Transaction {
  /** Référence du prestataire. */
  reference: string;
  /** Notre référence. */
  ref: string;
  amountXof: number;
  status: 'success' | 'failed' | 'pending';
}

/**
 * Contrat d'un prestataire de paiement. Pour en ajouter un : écrire une classe qui
 * remplit ce contrat, puis l'ajouter à la liste dans payments.module.ts.
 */
export interface PaymentProvider {
  readonly code: string;
  readonly name: string;
  readonly methods: Method[];
  /** Vrai si aucun argent réel ne circule. */
  readonly test: boolean;
  readonly enabledByDefault: boolean;
  /** Les clés nécessaires sont présentes. */
  readonly configured: boolean;
  /** Prépare la page de paiement et renvoie son adresse. */
  createCheckout(checkout: Checkout): Promise<string>;
  /** Interroge le prestataire : seule source de vérité sur une transaction. */
  verify(reference: string): Promise<Transaction>;
  /** Dernières transactions, pour retrouver un paiement dont la notification s'est perdue. */
  recent?(): Promise<Transaction[]>;
  /** Extrait la référence de transaction d'une notification. */
  referenceFrom(body: unknown): string | null;
}

export const PROVIDERS = Symbol('PROVIDERS');
export const isReference = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{4,80}$/.test(value);
