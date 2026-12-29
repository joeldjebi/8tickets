import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { Sharp } from 'sharp';
import { day, hour } from '../tickets/tickets.service.js';
import type { PaperSheet } from './papers.service.js';

const ASSETS = join(import.meta.dirname, '../../assets');
const font = (name: string) => join(ASSETS, 'fonts', `${name}.ttf`);
const RED = '#E31837';
const INK = '#2A060C';
const SOFT = '#76454D';
/** A4 : quatre billets par page, à découper aux ciseaux. */
const [W, H, N] = [595.28, 841.89, 4];
const T = H / N;
const QR = 112;

const xof = (n: number) =>
  n ? `${String(n).replace(/\B(?=(\d{3})+$)/g, ' ')} F` : 'Gratuit';

export async function papersPdf(
  { batch, event, place, tickets }: PaperSheet,
  cover: Sharp,
) {
  const { data: poster, info } = await cover
    .resize(500, 700, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: RED })
    .jpeg({ quality: 86 })
    .toBuffer({ resolveWithObject: true });
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    autoFirstPage: false,
    info: { Title: `Billets papier ${event.title}`, Author: '8Tickets' },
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
  const image = (
    doc as unknown as { openImage(src: Buffer): PDFKit.Mixins.ImageSrc }
  ).openImage(poster);
  /** Une ligne, réduite plutôt que coupée. */
  const line = (
    text: string,
    name: string,
    size: number,
    color: string,
    x: number,
    y: number,
    width: number,
  ) => {
    doc.font(name).fillColor(color).fontSize(size);
    let s = size;
    while (s > 6 && doc.widthOfString(text) > width) doc.fontSize((s -= 0.5));
    doc.text(text, x, y, { width, lineBreak: false });
  };

  tickets.forEach((t, i) => {
    if (i % N === 0) {
      doc.addPage();
      for (let k = 1; k < N; k++)
        doc
          .moveTo(0, k * T)
          .lineTo(W, k * T)
          .dash(4, { space: 4 })
          .lineWidth(0.7)
          .strokeColor('#B9A3A7')
          .stroke()
          .undash();
    }
    const y = (i % N) * T;
    // L'affiche à gauche, sur le rouge de la marque.
    const box = { x: 24, y: y + 20, w: 116, h: T - 40 };
    doc.rect(box.x, box.y, box.w, box.h).fill(RED);
    const k = Math.min(box.w / info.width, box.h / info.height);
    doc.image(
      image,
      box.x + (box.w - info.width * k) / 2,
      box.y + (box.h - info.height * k) / 2,
      { width: info.width * k },
    );

    const x = 158;
    const w = W - 24 - QR - 24 - x;
    doc.font('titre').fontSize(19).fillColor(INK);
    let size = 19;
    while (size > 10 && doc.heightOfString(event.title, { width: w }) > 48)
      doc.fontSize((size -= 1));
    doc.text(event.title, x, y + 20, { width: w, height: 50, lineGap: -3 });
    const when = day(event.startsAt).replace(/^./, (c) => c.toUpperCase());
    line(
      `${when} ${event.startsAt.getUTCFullYear()}, ${hour(event.startsAt)}`,
      'fort',
      10.5,
      INK,
      x,
      y + 76,
      w,
    );
    line(place, 'texte', 10, SOFT, x, y + 91, w);
    line(
      `Ouverture des portes à ${hour(event.doorsAt)}`,
      'texte',
      10,
      SOFT,
      x,
      y + 105,
      w,
    );
    line(t.place, 'titre', 16, RED, x, y + 126, w);
    line(
      `${batch.category} · ${xof(batch.priceXof)}`,
      'fort',
      11,
      INK,
      x,
      y + 147,
      w,
    );
    if (t.entrance) line(t.entrance, 'fort', 10.5, RED, x, y + 162, w);
    line(
      `N° ${t.number} · ${batch.label} · ${batch.id.slice(0, 4).toUpperCase()}`,
      'texte',
      8.5,
      SOFT,
      x,
      y + T - 32,
      w,
    );

    const qx = W - 24 - QR;
    const qy = y + 30;
    const { data, size: n } = QRCode.create(t.code, {
      errorCorrectionLevel: 'M',
      version: 2,
    }).modules;
    const u = QR / n;
    data.forEach((on, m) => {
      if (on)
        doc.rect(
          qx + (m % n) * u,
          qy + Math.floor(m / n) * u,
          u + 0.1,
          u + 0.1,
        );
    });
    doc.fill(INK);
    doc
      .font('texte')
      .fontSize(8.5)
      .fillColor(SOFT)
      .text(
        'Valable pour une seule entrée. Une copie sera refusée : le premier billet présenté entre.',
        qx - 6,
        qy + QR + 8,
        { width: QR + 12, align: 'center' },
      );
  });
  doc.end();
  return done;
}
