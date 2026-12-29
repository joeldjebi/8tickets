import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { DB, type Database } from '../db/db.module.js';
import {
  checkins,
  events,
  guestPasses,
  orders,
  orderSeats,
  ticketTypes,
} from '../db/schema.js';
import { onSale, placeLabel } from '../halls/plan.js';
import { OrdersService, ticketCode } from '../orders/orders.service.js';
import { TicketMailService } from '../orders/ticket-mail.service.js';
import { discreet } from '../passes/masked.js';
import { busyOf, pick } from './places.js';
import { checkFree } from './quota.js';
import type { GuestsDto } from './sell.dto.js';
import { type Scope, SellService } from './sell.service.js';

/** Invitations gratuites : de vraies places, sans frais ni commission, envoyées par e-mail. */
@Injectable()
export class GuestsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly sell: SellService,
    private readonly orders: OrdersService,
    private readonly mails: TicketMailService,
  ) {}

  async list(organizationId: Scope, id: string) {
    await this.sell.mine(organizationId, id);
    const rows = await this.db
      .select({
        id: guestPasses.id,
        name: guestPasses.name,
        email: orders.email,
        mailedAt: orders.mailedAt,
        cancelledAt: guestPasses.cancelledAt,
        createdAt: guestPasses.createdAt,
        seat: orderSeats.seat,
        category: orderSeats.category,
        entered: checkins.id,
      })
      .from(guestPasses)
      .innerJoin(orders, eq(orders.id, guestPasses.orderId))
      .innerJoin(orderSeats, eq(orderSeats.orderId, orders.id))
      .leftJoin(
        checkins,
        and(eq(checkins.seatId, orderSeats.id), eq(checkins.accepted, true)),
      )
      .where(eq(guestPasses.eventId, id))
      .orderBy(guestPasses.createdAt, guestPasses.name, orderSeats.seat);
    const guests = new Map<
      string,
      {
        id: string;
        name: string;
        email: string | null;
        mailed: boolean;
        cancelled: boolean;
        category: string;
        places: string[];
        entered: number;
      }
    >();
    for (const r of rows) {
      const g = guests.get(r.id) ?? {
        id: r.id,
        name: r.name,
        email: r.email,
        mailed: !!r.mailedAt,
        cancelled: !!r.cancelledAt,
        category: r.category,
        places: [],
        entered: 0,
      };
      g.places.push(placeLabel(r.seat).text);
      if (r.entered) g.entered++;
      guests.set(r.id, g);
    }
    const list = [...guests.values()].reverse();
    // Le super admin voit tout ; l'organisateur ne revoit jamais les coordonnées en entier.
    return organizationId ? list.map(discreet) : list;
  }

  async invite(
    organizationId: Scope,
    id: string,
    { guests, category, block }: GuestsDto,
  ) {
    await this.sell.mine(organizationId, id);
    // Des réservations abandonnées peuvent tenir les places voulues.
    await this.orders.releaseExpired();
    await this.db.transaction(async (tx) => {
      // Même verrou qu'un achat : l'événement ne peut pas être retiré ni changé pendant ce temps.
      const [event] = await tx
        .select()
        .from(events)
        .where(eq(events.id, id))
        .for('share');
      if (event.status !== 'published')
        throw new BadRequestException(
          'Mettez d’abord l’événement en ligne : les invités reçoivent leur billet tout de suite.',
        );
      if (event.startsAt <= new Date())
        throw new BadRequestException('Cet événement a déjà commencé.');
      const [type] = await tx
        .select()
        .from(ticketTypes)
        .where(
          and(eq(ticketTypes.eventId, id), eq(ticketTypes.name, category)),
        );
      if (!type) throw new BadRequestException('Choisissez une catégorie.');
      await checkFree(
        tx,
        event,
        guests.reduce((n, g) => n + g.seats, 0),
      );
      const busy = await busyOf(tx, id);
      const free = new Set<string>();
      for (const [seat, c] of onSale(event.plan, event.zones, event.paper))
        if (c === type.position && !busy.has(seat)) free.add(seat);
      const room = free.size;
      const now = new Date();
      const held: (typeof orderSeats.$inferInsert)[] = [];
      for (const g of guests) {
        const seats = pick(event.plan, free, g.seats, block);
        if (!seats)
          throw new ConflictException(
            block
              ? `Il n’y a plus assez de places « ${category} » dans le bloc ${block}.`
              : `Il ne reste que ${room} place${room > 1 ? 's' : ''} « ${category} ».`,
          );
        const [order] = await tx
          .insert(orders)
          .values({
            token: randomBytes(24).toString('base64url'),
            eventId: id,
            status: 'paid',
            email: g.email,
            feeXof: 0,
            totalXof: 0,
            expiresAt: now,
            paidAt: now,
          })
          .returning({ id: orders.id });
        await tx
          .insert(guestPasses)
          .values({ eventId: id, orderId: order.id, name: g.name });
        held.push(
          ...seats.map((seat) => ({
            orderId: order.id,
            eventId: id,
            seat,
            category,
            priceXof: 0,
            code: ticketCode(),
          })),
        );
      }
      const done = await tx
        .insert(orderSeats)
        // Toujours dans le même ordre que les achats : personne ne se bloque.
        .values(held.sort((a, b) => (a.seat < b.seat ? -1 : 1)))
        .onConflictDoNothing()
        .returning({ id: orderSeats.id });
      if (done.length !== held.length)
        throw new ConflictException(
          'Des places viennent d’être vendues. Recommencez.',
        );
    });
    this.mails.deliver();
    return this.list(organizationId, id);
  }

  /** Reprend les places d'un invité ; son billet n'ouvre plus la porte. */
  async cancel(organizationId: Scope, id: string, guest: string) {
    await this.sell.mine(organizationId, id);
    await this.db.transaction(async (tx) => {
      const [found] = await tx
        .select()
        .from(guestPasses)
        .where(
          and(
            eq(guestPasses.id, guest),
            eq(guestPasses.eventId, id),
            isNull(guestPasses.cancelledAt),
          ),
        )
        .for('update');
      if (!found) throw new NotFoundException('Invitation introuvable.');
      const [inside] = await tx
        .select({ id: checkins.id })
        .from(checkins)
        .innerJoin(orderSeats, eq(orderSeats.id, checkins.seatId))
        .where(
          and(
            eq(orderSeats.orderId, found.orderId),
            eq(checkins.accepted, true),
          ),
        )
        .limit(1);
      if (inside) throw new ConflictException('Cet invité est déjà entré.');
      const now = new Date();
      await tx
        .update(guestPasses)
        .set({ cancelledAt: now })
        .where(eq(guestPasses.id, guest));
      await tx
        .update(orders)
        // Sans date de paiement : si l'événement est annulé plus tard, cette personne n'est pas prévenue.
        .set({ status: 'cancelled', paidAt: null })
        .where(eq(orders.id, found.orderId));
      await tx
        .update(orderSeats)
        // `holderAt` : les téléphones des portes retirent ce billet de leur liste.
        .set({ active: false, holderAt: now })
        .where(eq(orderSeats.orderId, found.orderId));
    });
    return this.list(organizationId, id);
  }
}
