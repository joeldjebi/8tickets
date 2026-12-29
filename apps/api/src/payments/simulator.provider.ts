import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import {
  isReference,
  type Checkout,
  type Method,
  type PaymentProvider,
  type Transaction,
} from './provider.js';

/** Faux prestataire de développement : la page de paiement a deux boutons, réussir ou échouer. */
@Injectable()
export class SimulatorProvider implements PaymentProvider {
  readonly code = 'simulator';
  readonly name = 'Simulateur';
  readonly methods: Method[] = ['orange', 'mtn', 'moov', 'wave', 'card'];
  readonly test = true;
  readonly enabledByDefault = false;
  readonly configured: boolean;
  private readonly site: string;
  private readonly checkouts = new Map<string, Checkout>();
  private readonly transactions = new Map<string, Transaction>();

  constructor(config: ConfigService) {
    this.site = config.getOrThrow<string>('WEB_ORIGIN');
    this.configured =
      config.get('PAYMENT_SIMULATOR') === 'true' &&
      process.env.NODE_ENV !== 'production';
  }

  createCheckout(c: Checkout) {
    this.checkouts.set(c.ref, c);
    return Promise.resolve(
      `${this.site}/paiement-test?ref=${c.ref}&montant=${c.amountXof}`,
    );
  }

  /** Bouton de la fausse page de paiement. Renvoie l'adresse de retour, comme FineoPay. */
  finish(ref: string, status: 'success' | 'failed') {
    const c = this.configured && this.checkouts.get(ref);
    if (!c) throw new NotFoundException('Paiement de test introuvable.');
    const reference = `SIM${randomBytes(8).toString('hex')}`;
    this.transactions.set(reference, {
      reference,
      ref,
      amountXof: c.amountXof,
      status,
    });
    return `${c.returnUrl}?reference=${reference}&syncRef=${ref}&status=${status}`;
  }

  verify(reference: string) {
    const t = this.transactions.get(reference);
    return t ? Promise.resolve(t) : Promise.reject(new Error('inconnue'));
  }

  referenceFrom(body: unknown) {
    const reference = (body as { reference?: unknown } | null)?.reference;
    return isReference(reference) ? reference : null;
  }
}
