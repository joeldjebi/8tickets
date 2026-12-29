import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { Sharp } from 'sharp';
import { day, hour, type TicketSet } from './tickets.service.js';

const ASSETS = join(import.meta.dirname, '../../assets');
const font = (name: string) => join(ASSETS, 'fonts', `${name}.ttf`);
const WORDMARK = join(ASSETS, 'wallet/wordmark.png');
const RED = '#E31837';
const INK = '#2A060C';
const SOFT = '#76454D';
const W = 360;
const M = 26;

/** Un billet par page, dessiné comme celui du site. */
export async function ticketsPdf(
  { event, tickets, secured }: TicketSet,
  cover: Sharp,
) {
  const { data: poster, info } = await cover
    .resize(1400, 1100, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: RED })
    .jpeg({ quality: 88 })
    .toBuffer({ resolveWithObject: true });
  const doc = new PDFDocument({
    size: [W, 700],
    margin: 0,
    autoFirstPage: false,
    info: {
      Title: `${secured ? 'Reçu' : 'Billets'} ${event.title}`,
      Author: '8Tickets',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((ok, ko) => {
    doc.on('end', () => ok(Buffer.concat(chunks)));
    doc.on('error', ko);
  });
  doc.registerFont('titre', font('bricolage-grotesque-800'));
  doc.registerFont('fort', font('inter-600'));
  doc.registerFont('texte', font('inter-400'));
  const width = W - 2 * M;

  // Ouverte une seule fois : l'affiche n'est pas recopiée à chaque page.
  const image = (
    doc as unknown as { openImage(src: Buffer): PDFKit.Mixins.ImageSrc }
  ).openImage(poster);

  tickets.forEach((t, i) => {
    doc.addPage();
    doc.rect(0, 0, W, 330).fill(RED);
    doc.image(WORDMARK, M, 22, { width: 128 });
    const k = Math.min(width / info.width, 240 / info.height);
    doc.image(
      image,
      (W - info.width * k) / 2,
      72 + (240 - info.height * k) / 2,
      { width: info.width * k },
    );

    doc.fillColor(INK).font('titre').fontSize(27);
    // Un nom long rétrécit au lieu de déborder sur la suite.
    while (doc.heightOfString(event.title, { width, lineGap: -4 }) > 62)
      doc.fontSize((doc as unknown as { _fontSize: number })._fontSize - 1);
    doc.text(event.title, M, 348, { width, lineGap: -4 });
    doc
      .font('texte')
      .fontSize(12.5)
      .fillColor(SOFT)
      .text(
        `${day(event.startsAt).replace(/^./, (c) => c.toUpperCase())}, ${hour(event.startsAt)}`,
        M,
        doc.y + 6,
        { width },
      )
      .text(`${event.venue}, ${event.commune}`, { width })
      .text(`Ouverture des portes à ${hour(event.doorsAt)}`, { width });
    doc
      .font('fort')
      .fontSize(14)
      .fillColor(INK)
      .text(t.place, M, doc.y + 7, {
        width,
      })
      .font('texte')
      .fontSize(12.5)
      .fillColor(SOFT)
      .text(t.category, { width, continued: !!t.entrance });
    // Sur la même ligne : la hauteur du billet ne change pas.
    if (t.entrance)
      doc
        .text(' · ', { continued: true })
        .font('fort')
        .fillColor(RED)
        .text(t.entrance);

    doc
      .moveTo(M, 494)
      .lineTo(W - M, 494)
      .dash(5, { space: 4 })
      .lineWidth(1.2)
      .strokeColor('#C9B4B8')
      .stroke()
      .undash();

    if (secured) {
      doc
        .font('titre')
        .fontSize(22)
        .fillColor(RED)
        .text('Reçu, pas un billet', M, 516, { width, align: 'center' })
        .font('texte')
        .fontSize(12.5)
        .fillColor(INK)
        .text(
          'Ce papier ne permet pas d’entrer. Votre billet est sur votre téléphone, dans l’application 8Tickets ou par le lien reçu par e-mail.',
          M,
          doc.y + 6,
          { width, align: 'center' },
        )
        .text(
          'Pas de smartphone ? Présentez-vous au guichet avec le numéro et l’adresse e-mail de l’achat.',
          M,
          doc.y + 8,
          { width, align: 'center' },
        )
        .fontSize(9.5)
        .fillColor(SOFT)
        .text(`Place ${i + 1} sur ${tickets.length}`, M, 674, {
          width,
          align: 'center',
          lineBreak: false,
        });
      return;
    }
    const { data, size } = QRCode.create(t.code, {
      errorCorrectionLevel: 'M',
      version: 2,
    }).modules;
    const u = 150 / size;
    data.forEach((on, n) => {
      if (on)
        doc.rect(
          (W - 150) / 2 + (n % size) * u,
          512 + Math.floor(n / size) * u,
          // Léger recouvrement : pas de fines lignes blanches entre les modules.
          u + 0.1,
          u + 0.1,
        );
    });
    doc.fill(INK);
    doc
      .font('texte')
      .fontSize(9.5)
      .fillColor(SOFT)
      .text(
        `Billet ${i + 1} sur ${tickets.length}. Valable pour une seule entrée.`,
        M,
        674,
        { width, align: 'center', lineBreak: false },
      );
  });
  doc.end();
  return done;
}
