import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TicketSet } from './tickets.service.js';

const API = 'https://walletobjects.googleapis.com/walletobjects/v1';
const text = (value: string) => ({ defaultValue: { language: 'fr', value } });

@Injectable()
export class GoogleWallet {
  readonly ready: boolean;
  private readonly log = new Logger('Google Wallet');
  private readonly account?: { client_email: string; private_key: string };
  private readonly prefix: string;
  private readonly site: string;
  private readonly color: string;
  private access?: { token: string; until: number };

  constructor(config: ConfigService) {
    this.site = config.getOrThrow<string>('WEB_ORIGIN');
    this.color = config.get('GOOGLE_WALLET_BACKGROUND_COLOR') || '#E31837';
    this.prefix = `${config.get('GOOGLE_WALLET_ISSUER_ID')}.${config.get('GOOGLE_WALLET_CLASS_PREFIX') || '8tickets'}`;
    try {
      config.getOrThrow('GOOGLE_WALLET_ISSUER_ID');
      this.account = JSON.parse(
        readFileSync(
          config.getOrThrow<string>('GOOGLE_WALLET_SERVICE_ACCOUNT_PATH'),
          'utf8',
        ),
      ) as typeof this.account;
      this.ready = true;
    } catch (error) {
      this.ready = false;
      this.log.warn(`Désactivé : ${(error as Error).message}`);
    }
  }

  /** Enregistre les billets chez Google, puis renvoie le lien « Ajouter ». */
  async link({ event, tickets }: TicketSet) {
    const classId = `${this.prefix}_${event.id}`;
    // Google télécharge lui-même les images : elles doivent être sur un site public.
    const logo = this.site.startsWith('https://')
      ? { logo: { sourceUri: { uri: `${this.site}/logo-wallet.png` } } }
      : {};
    try {
      await this.save('eventTicketClass', {
        id: classId,
        issuerName: '8Tickets',
        eventName: text(event.title),
        venue: { name: text(event.venue), address: text(event.commune) },
        dateTime: {
          doorsOpen: event.doorsAt.toISOString(),
          start: event.startsAt.toISOString(),
        },
        hexBackgroundColor: this.color,
        reviewStatus: 'UNDER_REVIEW',
        ...logo,
      });
      const objects = tickets.map((t) => ({
        id: `${this.prefix}_${t.id}`,
        classId,
        state: 'ACTIVE',
        barcode: { type: 'QR_CODE', value: t.code },
        ticketType: text(t.category),
        seatInfo: {
          section: text(t.block),
          ...(t.row && t.seat ? { row: text(t.row), seat: text(t.seat) } : {}),
          ...(t.entrance
            ? { gate: text(t.entrance.replace('Entrée ', '')) }
            : {}),
        },
      }));
      for (const o of objects) await this.save('eventTicketObject', o);
      const jwt = this.sign({
        iss: this.account!.client_email,
        aud: 'google',
        typ: 'savetowallet',
        iat: Math.floor(Date.now() / 1000),
        origins: [this.site],
        payload: {
          eventTicketObjects: objects.map(({ id }) => ({ id, classId })),
        },
      });
      return `https://pay.google.com/gp/v/save/${jwt}`;
    } catch (error) {
      this.log.error((error as Error).message);
      throw new BadGatewayException(
        'Google Wallet ne répond pas. Réessayez, ou téléchargez le PDF.',
      );
    }
  }

  /** Crée, ou met à jour si l'élément existe déjà. */
  private async save(
    kind: string,
    body: { id: string } & Record<string, unknown>,
  ) {
    const created = await this.call('POST', kind, body);
    if (created.status === 409) {
      const updated = await this.call('PATCH', `${kind}/${body.id}`, body);
      if (!updated.ok) throw new Error(`${kind} : ${await reason(updated)}`);
    } else if (!created.ok)
      throw new Error(`${kind} : ${await reason(created)}`);
  }

  private async call(method: string, path: string, body: object) {
    return fetch(`${API}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${await this.token()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  }

  private async token() {
    if (this.access && this.access.until > Date.now()) return this.access.token;
    const now = Math.floor(Date.now() / 1000);
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: this.sign({
          iss: this.account!.client_email,
          scope: 'https://www.googleapis.com/auth/wallet_object.issuer',
          aud: 'https://oauth2.googleapis.com/token',
          iat: now,
          exp: now + 3600,
        }),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as {
      access_token?: string;
      error?: string;
    };
    if (!json.access_token) throw new Error(`connexion : ${json.error}`);
    this.access = { token: json.access_token, until: Date.now() + 50 * 60_000 };
    return json.access_token;
  }

  private sign(payload: object) {
    const part = (o: object) =>
      Buffer.from(JSON.stringify(o)).toString('base64url');
    const input = `${part({ alg: 'RS256', typ: 'JWT' })}.${part(payload)}`;
    return `${input}.${createSign('RSA-SHA256').update(input).sign(this.account!.private_key, 'base64url')}`;
  }
}

const reason = async (res: Response) => {
  const json = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return `${res.status} ${json?.error?.message ?? ''}`;
};
