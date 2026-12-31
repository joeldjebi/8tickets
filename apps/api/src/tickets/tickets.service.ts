import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { DB, type Database } from '../db/db.module.js';
import {
  checkins,
  events,
  organizations,
  placeCommune,
  placeName,
  venues,
} from '../db/schema.js';
import { CoversService } from '../events/covers.service.js';
import { entranceOf, placeLabel } from '../halls/plan.js';
import { qrPath } from '../orders/orders.service.js';
import {
  deviceOf,
  emailOf,
  holderOf,
  seatsOf,
  senderOf,
} from '../passes/holder.js';
import { protectionOf } from '../passes/protection.js';
import { keyName, refOf } from '../passes/seal.js';
import { insuredStates } from '../insurance/insurance.js';
import { resaleStates } from '../resale/resales.js';

/** Tout ce qu'il faut pour fabriquer les billets d'une commande payée. */
export interface TicketSet {
  orderId: string;
  /** Billets renforcés : le PDF n'est qu'un reçu, et il n'y a pas de Wallet. */
  secured: boolean;
  event: {
    id: string;
    title: string;
    organization: string;
    venue: string;
    commune: string;
    startsAt: Date;
    doorsAt: Date;
    coverFile: string;
  };
  tickets: {
    id: string;
    block: string;
    /** Absents debout. */
    row: string | null;
    seat: string | null;
    /** « Bloc C, rang 1, siège 3 » ou « Fosse, debout ». */
    place: string;
    /** « Entrée Business et First » ; `null` si la salle n'en réserve pas à cette place. */
    entrance: string | null;
    category: string;
    code: string;
  }[];
}

const format = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Abidjan',
    ...options,
  });
  return (d: Date) => f.format(d);
};
export const day = format({ weekday: 'long', day: 'numeric', month: 'long' });
export const shortDay = format({ day: 'numeric', month: 'short' });
export const hour = (d: Date) =>
  d.toISOString().slice(11, 16).replace(':', ' h ');

@Injectable()
export class TicketsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly covers: CoversService,
  ) {}

  async paid(token: string): Promise<TicketSet> {
    const { set } = await this.read(token);
    const kept = set.tickets.filter((t) => !t.sent);
    if (!set.secured && !kept.length)
      throw new ConflictException('Vous avez envoyé ces billets.');
    return { ...set, tickets: set.secured ? set.tickets : kept };
  }

  private async read(token: string) {
    const holder = await holderOf(this.db, token);
    const [row] = await this.db
      .select({
        event: events,
        venue: placeName,
        commune: placeCommune,
        organization: organizations.name,
      })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .innerJoin(organizations, eq(organizations.id, events.organizationId))
      .where(eq(events.id, holder.order.eventId));
    if (holder.order.status !== 'paid')
      throw new ConflictException(
        row.event.status === 'cancelled'
          ? 'Cet événement est annulé : ce billet n’est plus valable.'
          : 'Cette commande n’est pas encore payée.',
      );
    const { event, ...rest } = row;
    const [seats, protection] = await Promise.all([
      seatsOf(this.db, holder),
      protectionOf(this.db, event),
    ]);
    const set = {
      orderId: holder.order.id,
      secured: protection.secured,
      event: {
        id: event.id,
        title: event.title,
        startsAt: event.startsAt,
        doorsAt: event.doorsAt,
        coverFile: event.coverFile!,
        ...rest,
      },
      tickets: seats.map(({ seat: s, sent }) => {
        const { text: place, ...where } = placeLabel(s.seat);
        return {
          id: s.id,
          ...where,
          place,
          entrance: entranceOf(event, s.seat, s.category),
          category: s.category,
          code: s.code,
          sent,
        };
      }),
    };
    const [resale, insured] = await Promise.all([
      resaleStates(this.db, holder, seats, event),
      insuredStates(this.db, holder, seats, event),
    ]);
    return { holder, protection, set, resale, insured };
  }

  /** Ce que l'acheteur montre sur son téléphone. */
  async screen(token: string) {
    const { holder, protection, set, resale, insured } = await this.read(token);
    const { event, tickets, secured } = set;
    const used = await this.db
      .select({ seatId: checkins.seatId, at: checkins.scannedAt })
      .from(checkins)
      .where(
        and(
          inArray(
            checkins.seatId,
            tickets.map((t) => t.id),
          ),
          eq(checkins.accepted, true),
        ),
      );
    return {
      event,
      secured,
      /** Billet reçu : de qui, masqué. */
      receivedFrom: await senderOf(this.db, holder),
      ...(secured && {
        now: new Date(),
        revealAt: protection.revealAt,
        /** Nom du téléphone qui porte les billets ; vide tant qu'aucun ne l'a fait. */
        device: keyName(deviceOf(holder)),
        hasEmail: !!emailOf(holder),
      }),
      tickets: tickets.map((t) => ({
        place: t.place,
        entrance: t.entrance,
        category: t.category,
        ref: refOf(t.id),
        sent: t.sent,
        /** Revente possible, en cours ou faite ; absent sinon. */
        resale: resale.get(t.id),
        /** Billet assuré, et où en est sa demande ; absent sinon. */
        insurance: insured.get(t.id),
        qr: secured || t.sent ? null : qrPath(t.code),
        usedAt: used.find((u) => u.seatId === t.id)?.at ?? null,
      })),
    };
  }

  /** Affiche prête à être retravaillée. */
  async cover(file: string) {
    return sharp(await readFile(join(this.covers.dir, file)));
  }
}
