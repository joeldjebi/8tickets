import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PKPass } from 'passkit-generator';
import type { Sharp } from 'sharp';
import { day, hour, shortDay, type TicketSet } from './tickets.service.js';

const ASSETS = join(import.meta.dirname, '../../assets/wallet');
const IMAGES = [
  'icon.png',
  'icon@2x.png',
  'icon@3x.png',
  'logo.png',
  'logo@2x.png',
  'logo@3x.png',
];

@Injectable()
export class AppleWallet {
  readonly ready: boolean;
  private readonly log = new Logger('Apple Wallet');
  private readonly certificates?: {
    wwdr: Buffer;
    signerCert: Buffer;
    signerKey: Buffer;
    signerKeyPassphrase?: string;
  };

  constructor(private readonly config: ConfigService) {
    const file = (name: string) =>
      readFileSync(config.getOrThrow<string>(`APPLE_${name}`));
    try {
      this.certificates = {
        wwdr: file('WWDR_CERT_PATH'),
        signerCert: file('PASS_CERT_PATH'),
        signerKey: file('PASS_KEY_PATH'),
        signerKeyPassphrase: config.get('APPLE_PASS_KEY_PASSPHRASE'),
      };
      config.getOrThrow('APPLE_PASS_TYPE_IDENTIFIER');
      config.getOrThrow('APPLE_TEAM_IDENTIFIER');
      const { validTo } = new X509Certificate(this.certificates.signerCert);
      if (new Date(validTo) < new Date())
        throw new Error(`certificat expiré le ${validTo}`);
      this.ready = true;
    } catch (error) {
      this.ready = false;
      this.log.warn(`Désactivé : ${(error as Error).message}`);
    }
  }

  /** Un fichier .pkpass, ou un lot .pkpasses quand la commande a plusieurs billets. */
  async build(set: TicketSet, cover: Sharp) {
    const images = Object.fromEntries(
      await Promise.all(
        IMAGES.map(async (n) => [n, await readFile(join(ASSETS, n))] as const),
      ),
    );
    for (const [suffix, k] of [
      ['', 1],
      ['@2x', 2],
      ['@3x', 3],
    ] as const)
      images[`thumbnail${suffix}.png`] = await cover
        .clone()
        .resize(90 * k, 90 * k, { fit: 'inside' })
        .png()
        .toBuffer();
    const passes = set.tickets.map((t) => this.pass(set, t, images));
    return passes.length === 1
      ? {
          body: passes[0].getAsBuffer(),
          type: passes[0].mimeType,
          ext: 'pkpass',
        }
      : {
          body: PKPass.pack(...passes).getAsBuffer(),
          type: 'application/vnd.apple.pkpasses',
          ext: 'pkpasses',
        };
  }

  private pass(
    { event, orderId }: TicketSet,
    t: TicketSet['tickets'][number],
    images: Record<string, Buffer>,
  ) {
    const get = (k: string, fallback: string) =>
      this.config.get<string>(`APPLE_WALLET_${k}`) || fallback;
    const pass = new PKPass({ ...images }, this.certificates!, {
      formatVersion: 1,
      passTypeIdentifier: this.config.getOrThrow('APPLE_PASS_TYPE_IDENTIFIER'),
      teamIdentifier: this.config.getOrThrow('APPLE_TEAM_IDENTIFIER'),
      organizationName: get('ORGANIZATION_NAME', '8Tickets'),
      description: `Billet ${event.title}`,
      serialNumber: t.id,
      groupingIdentifier: orderId,
      foregroundColor: get('FOREGROUND_COLOR', 'rgb(255, 255, 255)'),
      backgroundColor: get('BACKGROUND_COLOR', 'rgb(227, 24, 55)'),
      labelColor: get('LABEL_COLOR', 'rgb(255, 214, 220)'),
    });
    pass.type = 'eventTicket';
    pass.headerFields.push({
      key: 'date',
      label: hour(event.startsAt),
      value: shortDay(event.startsAt),
    });
    pass.primaryFields.push({
      key: 'event',
      label: 'Événement',
      value: event.title,
    });
    pass.secondaryFields.push({
      key: 'venue',
      label: 'Lieu',
      value: `${event.venue}, ${event.commune}`,
    });
    if (t.entrance)
      pass.secondaryFields.push({
        key: 'gate',
        label: 'Entrée',
        value: t.entrance.replace('Entrée ', ''),
      });
    pass.auxiliaryFields.push(
      ...(t.row && t.seat
        ? [
            { key: 'block', label: 'Bloc', value: t.block },
            { key: 'row', label: 'Rang', value: t.row },
            { key: 'seat', label: 'Siège', value: t.seat },
          ]
        : [
            {
              key: 'block',
              label: t.block === 'Placement libre' ? 'Place' : 'Zone debout',
              value: t.block,
            },
          ]),
      { key: 'category', label: 'Catégorie', value: t.category },
    );
    pass.backFields.push(
      {
        key: 'when',
        label: 'Date',
        value: `${day(event.startsAt)}, ${hour(event.startsAt)}. Ouverture des portes à ${hour(event.doorsAt)}.`,
      },
      { key: 'organizer', label: 'Organisateur', value: event.organization },
      {
        key: 'rule',
        label: 'Entrée',
        value: 'Ce billet est valable pour une seule entrée.',
      },
    );
    pass.setBarcodes({
      format: 'PKBarcodeFormatQR',
      message: t.code,
      messageEncoding: 'iso-8859-1',
    });
    // Le billet remonte sur l'écran verrouillé à l'approche de l'événement.
    pass.setRelevantDate(event.doorsAt);
    pass.setExpirationDate(new Date(event.startsAt.getTime() + 24 * 3600_000));
    return pass;
  }
}
