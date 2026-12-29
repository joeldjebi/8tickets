import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface Account {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri: string;
}
export interface Push {
  title: string;
  body: string;
  /** Repère du billet à ouvrir quand on touche le message. */
  ticket?: string;
  /** Événement à ouvrir, sinon. */
  event?: string | null;
  /** Catégorie sur Android : chacune se coupe à part dans les réglages du téléphone. */
  channel?: 'billets' | 'nouveautes';
  /** Adresse d'une image, montrée par Android. L'iPhone n'affiche que le texte. */
  image?: string;
  /** Le même message reçu deux fois se remplace au lieu de s'empiler. */
  tag?: string;
}
/** `gone` : l'app a été retirée de ce téléphone, inutile de réessayer. */
export type Sent = 'ok' | 'gone' | 'later';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Envoie un message à un téléphone par Firebase (Android, et iPhone par Apple). */
@Injectable()
export class FirebaseSender {
  readonly ready: boolean;
  private readonly log = new Logger('Notifications');
  private readonly account?: Account;
  private readonly api: string;
  private access?: { token: string; until: number };

  constructor(config: ConfigService) {
    this.api = config.get('FCM_URL') || 'https://fcm.googleapis.com';
    const path =
      config.get<string>('FIREBASE_SERVICE_ACCOUNT_PATH') ||
      join(config.getOrThrow<string>('STORAGE_DIR'), 'app/push/firebase.json');
    try {
      this.account = JSON.parse(readFileSync(path, 'utf8')) as Account;
      this.ready = !!this.account.private_key;
    } catch {
      this.ready = false;
      this.log.warn(`Désactivées : il manque ${path}`);
    }
  }

  async send(
    token: string,
    { title, body, ticket, event, channel = 'billets', image, tag }: Push,
  ): Promise<Sent> {
    try {
      const res = await fetch(
        `${this.api}/v1/projects/${this.account!.project_id}/messages:send`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
          headers: {
            Authorization: `Bearer ${await this.login()}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: { title, body },
              data: {
                canal: channel,
                ...(ticket && { billet: ticket }),
                ...(event && { sortie: event }),
              },
              android: {
                priority: 'HIGH',
                notification: {
                  channel_id: channel,
                  ...(image && { image }),
                  ...(tag && { tag }),
                },
              },
              apns: {
                ...(tag && { headers: { 'apns-collapse-id': tag } }),
                payload: { aps: { sound: 'default' } },
              },
            },
          }),
        },
      );
      if (res.ok) return 'ok';
      const text = await res.text();
      if (/UNREGISTERED|SENDER_ID_MISMATCH/.test(text)) return 'gone';
      if (res.status === 400 && /registration token/i.test(text)) return 'gone';
      if (res.status === 401) this.access = undefined;
      this.log.error(`Firebase ${res.status} : ${text.slice(0, 300)}`);
    } catch (e) {
      this.log.error(`Firebase ne répond pas : ${(e as Error).message}`);
    }
    return 'later';
  }

  /** Laissez-passer Google, valable une heure. */
  private async login() {
    if (this.access && this.access.until > Date.now()) return this.access.token;
    const { client_email, private_key, token_uri } = this.account!;
    const iat = Math.floor(Date.now() / 1000);
    const claim = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      iss: client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: token_uri,
      iat,
      exp: iat + 3600,
    })}`;
    const signature = createSign('RSA-SHA256')
      .update(claim)
      .sign(private_key, 'base64url');
    const res = await fetch(token_uri, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${claim}.${signature}`,
      }),
    });
    if (!res.ok) throw new Error(`connexion refusée (${res.status})`);
    const { access_token, expires_in } = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.access = {
      token: access_token,
      until: Date.now() + (expires_in - 120) * 1000,
    };
    return access_token;
  }
}
