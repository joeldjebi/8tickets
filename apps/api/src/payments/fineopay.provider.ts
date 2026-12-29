import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  isReference,
  type Checkout,
  type Method,
  type PaymentProvider,
  type Transaction,
} from './provider.js';

type Json = Record<string, unknown>;
const object = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};

/** Documentation : https://devsandbox.fineopay.com/ */
@Injectable()
export class FineoPayProvider implements PaymentProvider {
  readonly code = 'fineopay';
  readonly name = 'FineoPay';
  readonly methods: Method[] = ['orange', 'mtn', 'moov', 'wave', 'card'];
  readonly enabledByDefault = true;
  readonly configured: boolean;
  readonly test: boolean;
  private readonly log = new Logger('FineoPay');
  private readonly base: string;
  private readonly checkoutPath: string;
  private readonly headers: Record<string, string>;

  constructor(config: ConfigService) {
    const get = (k: string) =>
      config.get<string>(`FINEOPAY_${k}`)?.trim() ?? '';
    this.base = get('BASE_URL').replace(/\/+$/, '');
    this.checkoutPath = get('CHECKOUT_PATH') || '/checkout-link';
    this.headers = {
      businessCode: get('BUSINESS_CODE'),
      apiKey: get('API_KEY'),
      'Content-Type': 'application/json',
    };
    this.test = !this.base.startsWith('https://api.fineopay.com/');
    this.configured = !!(
      this.base &&
      get('BUSINESS_CODE') &&
      get('API_KEY') &&
      get('CALLBACK_TOKEN')
    );
  }

  async createCheckout(c: Checkout) {
    const body = await this.call(this.checkoutPath, {
      title: c.title,
      amount: c.amountXof,
      callbackUrl: c.callbackUrl,
      redirectUrl: c.returnUrl,
      autoRedirect: true,
      syncRef: c.ref,
    });
    const link = object(body.data).checkoutLink;
    if (typeof link !== 'string' || !URL.canParse(link))
      throw new Error('réponse sans lien de paiement');
    // L'acheteur est envoyé à cette adresse : elle doit être chez FineoPay.
    const { hostname, origin } = new URL(link);
    if (
      !hostname.endsWith('.fineopay.com') &&
      origin !== new URL(this.base).origin
    )
      throw new Error(`lien de paiement inattendu (${hostname})`);
    return link;
  }

  async verify(reference: string) {
    const body = await this.call(
      `/transactions/${encodeURIComponent(reference)}`,
    );
    const t = this.read(object(object(body.data).transaction));
    if (!t || t.reference !== reference)
      throw new Error('transaction illisible ou étrangère au site');
    return t;
  }

  async recent() {
    const { transactions } = object((await this.call('/transactions')).data);
    return (Array.isArray(transactions) ? transactions : []).flatMap(
      (t) => this.read(object(t)) ?? [],
    );
  }

  /**
   * FineoPay ne renvoie pas `syncRef` dans une transaction, mais il renvoie notre
   * adresse de retour (site ou app), qui se termine par la référence du paiement. Seul le
   * détenteur de la clé API peut la choisir : elle relie donc les deux sûrement.
   */
  private read(t: Json): Transaction | null {
    const back = object(t.payLink).redirectUrl;
    const ref =
      typeof back === 'string'
        ? /\/(?:commande|retour-app)\/[\w-]+\/(8T[0-9A-F]{20})(?:[/?#]|$)/.exec(
            back,
          )?.[1]
        : undefined;
    if (
      !ref ||
      !isReference(t.reference) ||
      typeof t.amount !== 'number' ||
      t.direction !== 'cashin'
    )
      return null;
    if (t.status !== 'success' && t.status !== 'failed')
      this.log.warn(`Statut traité comme « en attente » : ${String(t.status)}`);
    return {
      reference: t.reference,
      ref,
      amountXof: t.amount,
      status:
        t.status === 'success' || t.status === 'failed' ? t.status : 'pending',
    };
  }

  referenceFrom(body: unknown) {
    const { reference } = object(body);
    return isReference(reference) ? reference : null;
  }

  private async call(path: string, body?: Json): Promise<Json> {
    const res = await fetch(this.base + path, {
      method: body ? 'POST' : 'GET',
      headers: this.headers,
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
    const json = object(await res.json().catch(() => null));
    if (!res.ok || json.success === false)
      throw new Error(
        `HTTP ${res.status} : ${typeof json.message === 'string' ? json.message.trim() : ''}`,
      );
    return json;
  }
}
