import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { DB, type Database } from '../db/db.module.js';
import {
  checkins,
  events,
  orders,
  orderSeats,
  paperBatches,
  paperTickets,
  placeCommune,
  placeName,
  ticketTypes,
  venues,
} from '../db/schema.js';
import {
  entranceOf,
  onSale,
  papierOf,
  placeLabel,
  type Papier,
  type Plan,
  type Zones,
} from '../halls/plan.js';
import { ticketCode } from '../orders/orders.service.js';
import { busyOf, pick } from './places.js';
import { checkFree } from './quota.js';
import type { MarkDto, PapersDto } from './sell.dto.js';
import { type Scope, SellService } from './sell.service.js';

/** Places gardées pour le papier, avec leur catégorie. */
const reserved = (e: { plan: Plan; zones: Zones; paper: Papier }) => {
  const all = onSale(e.plan, e.zones);
  return papierOf(e.plan, e.paper).flatMap((seat) => {
    const category = all.get(seat);
    return category === undefined ? [] : [{ seat, category }];
  });
};

/**
 * Billets papier avec QR code. Chacun tient une vraie place gardée par l'organisateur,
 * et passe par le même contrôle que les autres : une seule entrée, partout.
 */
@Injectable()
export class PapersService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sell: SellService,
  ) {}

  async list(organizationId: Scope, id: string) {
    const event = await this.sell.mine(organizationId, id);
    const [types, busy, batches] = await Promise.all([
      this.db
        .select()
        .from(ticketTypes)
        .where(eq(ticketTypes.eventId, id))
        .orderBy(asc(ticketTypes.position)),
      this.db.transaction((tx) => busyOf(tx, id)),
      this.db
        .select({
          id: paperBatches.id,
          label: paperBatches.label,
          category: paperBatches.category,
          priceXof: paperBatches.priceXof,
          createdAt: paperBatches.createdAt,
          total: sql<number>`count(*)::int`,
          void: sql<number>`count(*) filter (where not ${orderSeats.active})::int`,
          entered: sql<number>`count(${checkins.id})::int`,
          // Un billet entré a forcément été vendu, même si personne ne l'a noté.
          sold: sql<number>`count(*) filter (where ${orderSeats.active} and (${paperTickets.soldAt} is not null or ${checkins.id} is not null))::int`,
        })
        .from(paperBatches)
        .innerJoin(paperTickets, eq(paperTickets.batchId, paperBatches.id))
        .innerJoin(orderSeats, eq(orderSeats.id, paperTickets.seatId))
        .leftJoin(
          checkins,
          and(eq(checkins.seatId, orderSeats.id), eq(checkins.accepted, true)),
        )
        .where(eq(paperBatches.eventId, id))
        .groupBy(paperBatches.id)
        .orderBy(asc(paperBatches.createdAt)),
    ]);
    const kept = reserved(event);
    return {
      libre: event.plan.placement === 'libre',
      room: types.map((t) => {
        const mine = kept.filter((k) => k.category === t.position);
        return {
          category: t.name,
          color: t.color,
          priceXof: t.priceXof,
          total: mine.length,
          free: mine.filter((k) => !busy.has(k.seat)).length,
        };
      }),
      batches,
    };
  }

  async create(
    organizationId: Scope,
    id: string,
    { label, category, count, block, priceXof }: PapersDto,
  ) {
    await this.sell.mine(organizationId, id);
    await this.db.transaction(async (tx) => {
      // Les places gardées ne changent pas pendant qu'on imprime.
      const [event] = await tx
        .select()
        .from(events)
        .where(eq(events.id, id))
        .for('update');
      if (event.status !== 'published')
        throw new BadRequestException(
          'Mettez d’abord l’événement en ligne : le plan ne doit plus changer après l’impression.',
        );
      const [type] = await tx
        .select()
        .from(ticketTypes)
        .where(
          and(eq(ticketTypes.eventId, id), eq(ticketTypes.name, category)),
        );
      if (!type) throw new BadRequestException('Choisissez une catégorie.');
      await checkFree(tx, event, count);
      const busy = await busyOf(tx, id);
      const free = new Set(
        reserved(event)
          .filter((k) => k.category === type.position && !busy.has(k.seat))
          .map((k) => k.seat),
      );
      const room = free.size;
      const seats = pick(event.plan, free, count, block);
      if (!seats)
        throw new ConflictException(
          `Il reste ${room} place${room > 1 ? 's' : ''} « ${category} » gardée${room > 1 ? 's' : ''} pour le papier${block ? ', tous blocs réunis' : ''}. Gardez-en plus sur le plan, ou imprimez moins de billets.`,
        );
      const now = new Date();
      const [order] = await tx
        .insert(orders)
        .values({
          token: randomBytes(24).toString('base64url'),
          eventId: id,
          status: 'paper',
          feeXof: 0,
          totalXof: 0,
          expiresAt: now,
          // Date lue par les téléphones des portes pour recevoir les nouveaux billets.
          paidAt: now,
        })
        .returning({ id: orders.id });
      const rows = await tx
        .insert(orderSeats)
        .values(
          seats.map((seat) => ({
            orderId: order.id,
            eventId: id,
            seat,
            category,
            priceXof: priceXof ?? type.priceXof,
            code: ticketCode(),
          })),
        )
        .returning({ id: orderSeats.id, seat: orderSeats.seat });
      const [batch] = await tx
        .insert(paperBatches)
        .values({
          eventId: id,
          orderId: order.id,
          label,
          category,
          priceXof: priceXof ?? type.priceXof,
        })
        .returning({ id: paperBatches.id });
      await tx.insert(paperTickets).values(
        seats.map((seat, i) => ({
          batchId: batch.id,
          number: i + 1,
          seatId: rows.find((r) => r.seat === seat)!.id,
        })),
      );
    });
    return this.list(organizationId, id);
  }

  /** Note des billets vendus ou rendus, ou les annule : leur place redevient libre pour le papier. */
  async mark(
    organizationId: Scope,
    id: string,
    batch: string,
    { from, to, state }: MarkDto,
  ) {
    await this.batch(organizationId, id, batch);
    if (to < from)
      throw new BadRequestException(
        'Le dernier numéro doit suivre le premier.',
      );
    const range = and(
      eq(paperTickets.batchId, batch),
      gte(paperTickets.number, from),
      lte(paperTickets.number, to),
    );
    await this.db.transaction(async (tx) => {
      const list = await tx
        .select({
          number: paperTickets.number,
          seatId: paperTickets.seatId,
          active: orderSeats.active,
          entered: checkins.id,
        })
        .from(paperTickets)
        .innerJoin(orderSeats, eq(orderSeats.id, paperTickets.seatId))
        .leftJoin(
          checkins,
          and(eq(checkins.seatId, orderSeats.id), eq(checkins.accepted, true)),
        )
        .where(range)
        .orderBy(asc(paperTickets.number));
      if (list.length !== to - from + 1)
        throw new BadRequestException(
          'Ces numéros ne sont pas tous dans ce lot.',
        );
      if (state !== 'void') {
        await tx
          .update(paperTickets)
          .set({ soldAt: state === 'sold' ? new Date() : null })
          .where(range);
        return;
      }
      const inside = list.find((t) => t.entered);
      if (inside)
        throw new ConflictException(
          `Le billet n° ${inside.number} est déjà entré : il ne peut plus être annulé.`,
        );
      await tx
        .update(orderSeats)
        // `holderAt` : les téléphones des portes retirent ces billets de leur liste.
        .set({ active: false, holderAt: new Date() })
        .where(
          and(
            inArray(
              orderSeats.id,
              list.map((t) => t.seatId),
            ),
            eq(orderSeats.active, true),
          ),
        );
    });
    return this.list(organizationId, id);
  }

  /** De quoi imprimer un lot ; les billets annulés n'y sont plus. */
  async sheet(organizationId: Scope, id: string, batch: string) {
    const found = await this.batch(organizationId, id, batch);
    const [row] = await this.db
      .select({ event: events, venue: placeName, commune: placeCommune })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(eq(events.id, id));
    const tickets = await this.db
      .select({
        number: paperTickets.number,
        seat: orderSeats.seat,
        code: orderSeats.code,
      })
      .from(paperTickets)
      .innerJoin(orderSeats, eq(orderSeats.id, paperTickets.seatId))
      .where(and(eq(paperTickets.batchId, batch), eq(orderSeats.active, true)))
      .orderBy(asc(paperTickets.number));
    if (!tickets.length)
      throw new ConflictException('Tous les billets de ce lot sont annulés.');
    return {
      batch: found,
      event: row.event,
      place: `${row.venue}, ${row.commune}`,
      tickets: tickets.map((t) => ({
        ...t,
        place: placeLabel(t.seat).text,
        entrance: entranceOf(row.event, t.seat, found.category),
      })),
    };
  }

  private async batch(organizationId: Scope, id: string, batch: string) {
    await this.sell.mine(organizationId, id);
    const [found] = await this.db
      .select()
      .from(paperBatches)
      .where(and(eq(paperBatches.id, batch), eq(paperBatches.eventId, id)));
    if (!found) throw new NotFoundException('Lot introuvable.');
    return found;
  }
}
export type PaperSheet = Awaited<ReturnType<PapersService['sheet']>>;
