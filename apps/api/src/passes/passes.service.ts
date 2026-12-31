import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { and, asc, count, eq } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import { DB, type Database, type Tx } from '../db/db.module.js';
import { checkins, events, orderSeats, passes } from '../db/schema.js';
import { DeviceMail, SentMail, TransferMail } from '../mail/mails.js';
import { ticketCode } from '../orders/orders.service.js';
import { RetrievalService } from '../orders/retrieval.service.js';
import { TicketMailService } from '../orders/ticket-mail.service.js';
import {
  bind,
  deviceOf,
  emailOf,
  type Holder,
  holderOf,
  owns,
} from './holder.js';
import { masked } from './masked.js';
import type { DeviceDto, SendDto, SignedDto } from './passes.dto.js';
import { claimOn } from '../insurance/insurance.js';
import { activeOn } from '../resale/resales.js';
import { protectionOf } from './protection.js';
import { isKey, keyName, refOf, signedBy } from './seal.js';

/** Une signature de demande vaut cinq minutes. */
const SIGNED_S = 300;
/** Un billet qui passe de main en main sans fin sert surtout à envoyer des e-mails. */
const MAX_SENDS = 6;

/** Billets renforcés : un seul téléphone, et l'envoi à quelqu'un d'autre. */
@Injectable()
export class PassesService {
  private readonly log = new Logger('Billets renforcés');

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly codes: RetrievalService,
    private readonly mails: TicketMailService,
  ) {}

  /** Attache les billets de ce lien à un téléphone. */
  async device(token: string, { key, request, code }: DeviceDto) {
    if (!isKey(key)) throw new BadRequestException('Clé de téléphone refusée.');
    const holder = await this.secured(token);
    const current = deviceOf(holder);
    if (current !== key) {
      if (current) {
        if (!request || !code)
          throw new ForbiddenException(
            'Ces billets sont déjà sur un autre téléphone. Demandez un code pour les déplacer.',
          );
        const email = await this.codes.verify(request, code.replace(/\s/g, ''));
        if (email !== emailOf(holder))
          throw new BadRequestException('Ce code n’est pas pour ces billets.');
      }
      // Pris entre-temps par un autre téléphone : il faudra un code.
      const done = await bind(this.db, holder, key, current);
      if (!done)
        throw new ConflictException(
          'Ces billets viennent de changer de téléphone. Rechargez la page.',
        );
    }
    return { device: keyName(key) };
  }

  /** Envoie au porteur le code qui déplace ses billets sur un autre téléphone. */
  async deviceCode(token: string) {
    const holder = await this.secured(token);
    const email = emailOf(holder);
    if (!email)
      throw new BadRequestException(
        'Ces billets ont été achetés sans adresse e-mail. Présentez-vous au guichet de l’événement.',
      );
    const request = randomUUID();
    const [order] = await this.mails.describe([holder]);
    void this.codes.send(request, email, (code, minutes) =>
      this.mailer.send(DeviceMail, {
        to: email,
        data: { code, minutes, title: order?.title ?? 'votre événement' },
      }),
    );
    return { id: request, sentTo: masked(email) };
  }

  /** Envoie un billet à quelqu'un : il quitte aussitôt ce téléphone. */
  async send(token: string, dto: SendDto) {
    const holder = await this.secured(token);
    const email = dto.email;
    if (email === emailOf(holder))
      throw new BadRequestException('C’est votre propre adresse e-mail.');
    checkSigned(holder, dto, `8tickets/envoi/${dto.ref}/${email}/${dto.at}`);
    const pass = await this.db.transaction(async (tx) => {
      const seat = await this.lock(tx, holder, dto.ref);
      if (await activeOn(tx, seat.id))
        throw new ConflictException(
          'Ce billet est en revente. Retirez-le de la vente pour l’envoyer.',
        );
      if (await claimOn(tx, seat.id))
        throw new ConflictException(
          'Vous avez demandé le remboursement de ce billet. Annulez cette demande pour l’envoyer.',
        );
      const [{ n }] = await tx
        .select({ n: count() })
        .from(passes)
        .where(eq(passes.seatId, seat.id));
      if (n >= MAX_SENDS)
        throw new BadRequestException(
          'Ce billet a déjà été envoyé trop de fois.',
        );
      const [made] = await tx
        .insert(passes)
        .values({
          token: randomBytes(24).toString('base64url'),
          seatId: seat.id,
          fromPassId: holder.pass?.id ?? null,
          email,
        })
        .returning();
      await this.hand(tx, seat.id, made.id);
      return made;
    });
    void this.announce(holder, pass);
  }

  /** Reprend un billet envoyé, tant que l'autre ne l'a pas mis sur son téléphone. */
  async takeBack(token: string, dto: SignedDto) {
    const holder = await this.secured(token);
    checkSigned(holder, dto, `8tickets/reprise/${dto.ref}/${dto.at}`);
    await this.db.transaction(async (tx) => {
      const seat = await this.lock(tx, holder, dto.ref, false);
      const [pass] = seat.passId
        ? await tx
            .select()
            .from(passes)
            .where(eq(passes.id, seat.passId))
            .for('update')
        : [];
      if (
        !pass ||
        pass.resaleId ||
        pass.fromPassId !== (holder.pass?.id ?? null)
      )
        throw new ConflictException('Ce billet n’est plus à reprendre.');
      if (pass.deviceKey)
        throw new ConflictException(
          'Trop tard : ce billet est déjà sur le téléphone de l’autre personne.',
        );
      await tx
        .update(passes)
        .set({ cancelledAt: new Date() })
        .where(eq(passes.id, pass.id));
      await this.hand(tx, seat.id, pass.fromPassId);
    });
  }

  /** Change le porteur. Le code change aussi : un ancien PDF ne vaut plus rien. */
  private async hand(tx: Tx, seatId: string, passId: string | null) {
    await tx
      .update(orderSeats)
      .set({ passId, code: ticketCode(), holderAt: new Date() })
      .where(eq(orderSeats.id, seatId));
  }

  /** La place, réservée le temps du changement, si elle est encore au porteur et n'a pas servi. */
  private async lock(tx: Tx, holder: Holder, ref: string, mine = true) {
    const seats = await tx
      .select()
      .from(orderSeats)
      .where(eq(orderSeats.orderId, holder.order.id))
      .orderBy(asc(orderSeats.id))
      .for('update');
    const seat = seats.find(
      (s) =>
        refOf(s.id) === ref && (!holder.pass || holder.pass.seatId === s.id),
    );
    if (!seat) throw new NotFoundException('Billet introuvable.');
    if (mine && !owns(holder, seat))
      throw new ConflictException('Ce billet a déjà été envoyé.');
    const [used] = await tx
      .select({ id: checkins.id })
      .from(checkins)
      .where(and(eq(checkins.seatId, seat.id), eq(checkins.accepted, true)));
    if (used) throw new ConflictException('Ce billet a déjà servi à l’entrée.');
    return seat;
  }

  private async secured(token: string) {
    const holder = await holderOf(this.db, token);
    if (holder.order.status !== 'paid')
      throw new ConflictException('Cette commande n’est pas encore payée.');
    const [event] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, holder.order.eventId));
    if (!(await protectionOf(this.db, event)).secured)
      throw new BadRequestException(
        'Les billets de cet événement s’ouvrent sur tous les téléphones.',
      );
    return holder;
  }

  private async announce(from: Holder, pass: typeof passes.$inferSelect) {
    const sender = emailOf(from);
    try {
      const [order] = await this.mails.describe([{ order: from.order, pass }]);
      await this.mailer.send(TransferMail, {
        to: pass.email,
        data: { ...order, from: sender && masked(sender) },
      });
      if (sender)
        await this.mailer.send(SentMail, {
          to: sender,
          data: {
            title: order.title,
            place: order.seats[0].label,
            to: masked(pass.email),
          },
        });
    } catch (e) {
      this.log.error(`Envoi d’un billet : ${String(e)}`);
    }
  }
}

/** Un geste demandé par le téléphone qui porte les billets, et par lui seul. */
export function checkSigned(
  holder: Holder,
  dto: { at?: number; signature?: string },
  message: string,
) {
  if (Math.abs(Date.now() / 1000 - (dto.at ?? 0)) > SIGNED_S)
    throw new BadRequestException(
      'L’heure de ce téléphone n’est pas juste. Rechargez la page.',
    );
  if (
    !signedBy(
      deviceOf(holder),
      message,
      Buffer.from(dto.signature ?? '', 'base64url'),
    )
  )
    throw new ForbiddenException(
      'Faites-le depuis le téléphone qui porte ces billets.',
    );
}
