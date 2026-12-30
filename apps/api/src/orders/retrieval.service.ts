import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { isEmail } from 'class-validator';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  lt,
  sql,
  type SQL,
} from 'drizzle-orm';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { DB, type Database } from '../db/db.module.js';
import {
  events,
  orders,
  orderSeats,
  passes,
  retrievals,
} from '../db/schema.js';
import { FindMail } from '../mail/mails.js';
import { bind, deviceOf, senderOf } from '../passes/holder.js';
import { masked } from '../passes/masked.js';
import { protectionOf } from '../passes/protection.js';
import { isKey } from '../passes/seal.js';
import { TicketMailService } from './ticket-mail.service.js';

const CODE_MS = 15 * 60_000;
const CODE_ATTEMPTS = 5;
const CODES_PER_HOUR = 5;
const HOUR = 3_600_000;
/** Un même numéro a pu acheter avec plusieurs adresses. */
const MAX_ADDRESSES = 3;
const COMING = () => gt(events.startsAt, new Date(Date.now() - 48 * HOUR));
const digest = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Billets perdus. Connaître le numéro ou l'e-mail d'un acheteur ne suffit jamais :
 * le code et les liens partent seulement à l'adresse donnée à l'achat.
 */
@Injectable()
export class RetrievalService {
  private readonly log = new Logger('Billets retrouvés');

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly mails: TicketMailService,
  ) {}

  async request(contact: string) {
    const request = randomUUID();
    if (contact.includes('@')) {
      if (!isEmail(contact))
        throw new BadRequestException('Entrez une adresse e-mail valide.');
      // Même réponse qu'il y ait des billets ou non : elle ne dit pas qui a acheté.
      void this.find(request, contact);
      return { id: request, sentTo: [masked(contact)], sure: false };
    }
    const phone = contact
      .replace(/\D/g, '')
      .replace(/^(00)?225(?=\d{10}$)/, '');
    if (!/^(01|05|07)\d{8}$/.test(phone))
      throw new BadRequestException(
        'Entrez une adresse e-mail, ou un numéro à 10 chiffres qui commence par 01, 05 ou 07.',
      );
    const found = await this.upcoming(eq(orders.phone, phone), 'resale');
    if (!found.length)
      throw new NotFoundException(
        'Aucun billet à venir avec ce numéro. Essayez avec votre adresse e-mail.',
      );
    const emails = [
      ...new Set(found.flatMap((o) => o.order.email ?? [])),
    ].slice(0, MAX_ADDRESSES);
    if (!emails.length)
      throw new NotFoundException(
        'Ces billets ont été achetés sans adresse e-mail : nous ne pouvons pas vous les envoyer. Ouvrez-les sur le téléphone utilisé pour l’achat.',
      );
    for (const email of emails) void this.find(request, email);
    return { id: request, sentTo: emails.map(masked), sure: true };
  }

  /**
   * Le bon code donne les commandes à venir de l'adresse qui l'a reçu, et les billets
   * qu'on lui a envoyés. Avec la clé d'un téléphone, les billets renforcés s'y installent.
   */
  async open(request: string, code: string, key?: string) {
    if (key && !isKey(key))
      throw new BadRequestException('Clé de téléphone refusée.');
    const found = await this.held(await this.verify(request, code));
    for (const h of found) {
      if (!key || deviceOf(h) === key) continue;
      if ((await protectionOf(this.db, h.event)).secured)
        await bind(this.db, h, key, deviceOf(h));
    }
    return {
      orders: await Promise.all(
        found.map(async (h) => ({
          token: (h.pass ?? h.order).token,
          event: h.event.slug,
          receivedFrom: await senderOf(this.db, h),
        })),
      ),
    };
  }

  /** L'adresse qui a reçu ce code. Il ne sert qu'une fois. */
  async verify(request: string, code: string) {
    // L'essai est compté avant d'être jugé : des envois simultanés n'en gagnent pas.
    const pending = await this.db
      .update(retrievals)
      .set({ attempts: sql`${retrievals.attempts} + 1` })
      .where(
        and(
          eq(retrievals.request, request),
          lt(retrievals.attempts, CODE_ATTEMPTS),
          gt(retrievals.expiresAt, new Date()),
        ),
      )
      .returning();
    const mine = pending.find((p) => p.codeHash === digest(`${p.id}:${code}`));
    const [once] = mine
      ? await this.db
          .delete(retrievals)
          .where(eq(retrievals.id, mine.id))
          .returning()
      : [];
    if (!once)
      throw new BadRequestException(
        'Ce code n’est pas le bon, ou il n’est plus valable. Vérifiez-le, ou demandez-en un nouveau.',
      );
    return once.email;
  }

  /** Commandes payées dont l'événement n'est pas fini, les plus récentes d'abord. */
  private upcoming(who: SQL, ...more: 'resale'[]) {
    return this.db
      .select({ order: orders, event: events })
      .from(orders)
      .innerJoin(events, eq(events.id, orders.eventId))
      .where(
        and(who, inArray(orders.status, ['paid', 'plan', ...more]), COMING()),
      )
      .orderBy(desc(orders.paidAt), asc(orders.id))
      .limit(20);
  }

  /** Tout ce qu'une adresse porte encore : ses achats, et les billets reçus. */
  private async held(email: string) {
    const [bought, received] = await Promise.all([
      this.upcoming(eq(orders.email, email)),
      this.db
        .select({ order: orders, event: events, pass: passes })
        .from(passes)
        // Un billet renvoyé plus loin n'est plus à elle.
        .innerJoin(orderSeats, eq(orderSeats.passId, passes.id))
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .innerJoin(events, eq(events.id, orders.eventId))
        .where(
          and(eq(passes.email, email), eq(orders.status, 'paid'), COMING()),
        )
        .orderBy(desc(passes.createdAt))
        .limit(20),
    ]);
    return [...bought.map((o) => ({ ...o, pass: null })), ...received].sort(
      (a, b) => a.event.startsAt.getTime() - b.event.startsAt.getTime(),
    );
  }

  private async find(request: string, email: string) {
    const found = await this.held(email);
    if (!found.length) return;
    await this.send(request, email, async (code, minutes) =>
      this.mailer.send(FindMail, {
        to: email,
        data: { code, minutes, orders: await this.mails.describe(found) },
      }),
    );
  }

  /** Crée un code pour cette adresse et le remet à `deliver`. */
  async send(
    request: string,
    email: string,
    deliver: (code: string, minutes: number) => Promise<unknown>,
  ) {
    try {
      const hourAgo = new Date(Date.now() - HOUR);
      await this.db.delete(retrievals).where(lt(retrievals.createdAt, hourAgo));
      const id = randomUUID();
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      // Compté et écrit d'un bloc : des demandes simultanées ne dépassent pas la limite.
      const kept = await this.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`billets/${email}`}, 0))`,
        );
        const [{ sent }] = await tx
          .select({ sent: count() })
          .from(retrievals)
          .where(eq(retrievals.email, email));
        if (sent >= CODES_PER_HOUR) return false;
        await tx.insert(retrievals).values({
          id,
          request,
          email,
          codeHash: digest(`${id}:${code}`),
          expiresAt: new Date(Date.now() + CODE_MS),
        });
        return true;
      });
      if (!kept)
        return this.log.warn('Trop de codes demandés pour une adresse.');
      await deliver(code, CODE_MS / 60_000);
    } catch (e) {
      this.log.error(`Code non envoyé : ${String(e)}`);
    }
  }
}
