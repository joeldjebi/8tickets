import type { Logger } from '@nestjs/common';
import { MailError, type Mailer } from '@nestjs/mail';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Database } from '../db/db.module.js';
import { type orders, pushDevices } from '../db/schema.js';
import { PlanMail } from '../mail/mails-gestion.js';
import { keyName } from '../passes/seal.js';
import type { FirebaseSender } from '../push/firebase.sender.js';

export interface BuyerMessage {
  title: string;
  lines: string[];
  button: string;
}
/** Écrit à un acheteur, sur ses téléphones et par e-mail. Faux : rien n'est parti, il faudra réessayer. */
export async function tellBuyer(
  {
    db,
    mailer,
    firebase,
    log,
  }: {
    db: Database;
    mailer: Mailer;
    firebase: FirebaseSender;
    log: Logger;
  },
  order: typeof orders.$inferSelect,
  m: BuyerMessage,
) {
  let sent = 0,
    again = false;
  if (firebase.ready) {
    const devices = await db
      .select()
      .from(pushDevices)
      .where(and(eq(pushDevices.orderId, order.id), isNull(pushDevices.passId)))
      .orderBy(desc(pushDevices.createdAt));
    for (const d of devices) {
      const done = await firebase.send(d.token, {
        title: m.title,
        body: m.lines.join(' '),
        ticket: keyName(order.token)!,
      });
      if (done === 'ok') sent++;
      if (done === 'later') again = true;
      if (done === 'gone')
        await db.delete(pushDevices).where(eq(pushDevices.token, d.token));
    }
  }
  if (order.email)
    try {
      await mailer.send(PlanMail, {
        to: order.email,
        data: { ...m, token: order.token },
      });
      sent++;
    } catch (e) {
      log.error(`Commande ${order.id} : ${String(e)}`);
      again ||= !(e instanceof MailError && e.permanent);
    }
  return !again || sent > 0;
}
