import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import type { Payout } from './payouts.service.js';

const ASSETS = join(import.meta.dirname, '../../assets');
const font = (name: string) => join(ASSETS, 'fonts', `${name}.ttf`);
const RED = '#E31837';
const INK = '#2A060C';
const SOFT = '#76454D';
const W = 595;
const M = 56;

/** Reçu de reversement, une page A4. */
export function receiptPdf(p: Payout) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    info: { Title: `Reçu ${p.number}`, Author: '8Tickets' },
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

  doc.rect(0, 0, W, 112).fill(RED);
  doc.image(join(ASSETS, 'wallet/wordmark.png'), M, 40, { width: 150 });
  doc
    .font('fort')
    .fontSize(14)
    .fillColor('#FFFFFF')
    .text(p.number, M, 50, { width, align: 'right' });

  doc
    .font('titre')
    .fontSize(28)
    .fillColor(INK)
    .text('Reçu de reversement', M, 152, { width });
  doc
    .font('titre')
    .fontSize(46)
    .fillColor(p.cancelledAt ? SOFT : RED)
    .text(
      `${p.amountXof.toLocaleString('fr-FR').replace(/\s/g, ' ')} F CFA`,
      M,
      198,
      { width, strike: !!p.cancelledAt },
    );
  let y = 278;
  if (p.cancelledAt) {
    doc
      .font('fort')
      .fontSize(13)
      .fillColor(RED)
      .text(`Annulé : ${p.cancelReason}`, M, y, { width });
    y = doc.y + 18;
  }
  const date = new Date(`${p.paidOn}T00:00:00Z`).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  for (const [name, value] of [
    ['Versé à', p.organization],
    ['Pour l’événement', p.event],
    ['Date du versement', date],
    ['Moyen', p.method],
    ['Référence', p.reference],
    ['Note', p.note],
  ]) {
    if (!value) continue;
    doc
      .moveTo(M, y)
      .lineTo(W - M, y)
      .lineWidth(1)
      .strokeColor('#EADDE0')
      .stroke();
    doc
      .font('texte')
      .fontSize(12)
      .fillColor(SOFT)
      .text(name!, M, y + 14, { width: 150 });
    doc
      .font('fort')
      .fillColor(INK)
      .text(value, M + 160, y + 14, { width: width - 160 });
    y = doc.y + 14;
  }
  doc
    .font('texte')
    .fontSize(10)
    .fillColor(SOFT)
    .text(
      'Part de l’organisateur sur les billets vendus par 8Tickets, commission retirée.',
      M,
      y + 20,
      { width },
    );
  doc.end();
  return done;
}
