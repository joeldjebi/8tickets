import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { and, eq, exists, gt, inArray, isNotNull, isNull } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import {
  checkins,
  events,
  orders,
  passes,
  placeCommune,
  placeName,
  pushDevices,
  venues,
} from '../db/schema.js';
import { when } from '../orders/ticket-mail.service.js';
import { holderOf, seatsOf } from '../passes/holder.js';
import { protectionOf } from '../passes/protection.js';
import { keyName } from '../passes/seal.js';
import { FirebaseSender } from './firebase.sender.js';

type Device = typeof pushDevices.$inferSelect;

/** Prévient les acheteurs : billets prêts, QR code apparu, date ou lieu changés. */
@Injectable()
export class PushService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Notifications');
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly firebase: FirebaseSender,
  ) {}

  onApplicationBootstrap() {
    if (this.firebase.ready)
      this.timer = setInterval(() => void this.run(), 60_000);
  }
  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  /** L'app est ouverte sur ce billet : elle affiche déjà ce qu'il y a à savoir. */
  async register(link: string, token: string, platform: string) {
    const { order, pass } = await holderOf(this.db, link);
    const { event, place } = await this.event(order.eventId);
    const { revealAt } = await protectionOf(this.db, event);
    const now = new Date();
    const known = {
      platform,
      knownStart: event.startsAt,
      knownPlace: place,
      readyAt: order.status === 'paid' ? now : null,
      ...(revealAt <= now && { revealedAt: now }),
      ...(event.status === 'cancelled' && { cancelToldAt: now }),
    };
    await this.db
      .insert(pushDevices)
      .values({ orderId: order.id, passId: pass?.id ?? null, token, ...known })
      .onConflictDoUpdate({
        target: [pushDevices.orderId, pushDevices.passId, pushDevices.token],
        set: known,
      });
    return { ok: true };
  }

  /** Un seul passage à la fois. */
  run() {
    return (this.running ??= this.sweep()
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.running = undefined)));
  }

  private async event(id: string) {
    const [row] = await this.db
      .select({ event: events, venue: placeName, commune: placeCommune })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(eq(events.id, id));
    return { event: row.event, place: `${row.venue}, ${row.commune}` };
  }

  private async sweep() {
    const coming = await this.db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.status, 'published'),
          gt(events.startsAt, new Date()),
          exists(
            this.db
              .select({ id: orders.id })
              .from(orders)
              .innerJoin(pushDevices, eq(pushDevices.orderId, orders.id))
              .where(
                and(eq(orders.eventId, events.id), eq(orders.status, 'paid')),
              ),
          ),
        ),
      );
    for (const { id } of coming) await this.sweepEvent(id);
    await this.sweepCancelled();
  }

  /** Événements annulés depuis moins d'une semaine : un seul message par téléphone. */
  private async sweepCancelled() {
    const list = await this.db
      .select({
        device: pushDevices,
        link: orders.token,
        pass: passes,
        event: events,
      })
      .from(pushDevices)
      .innerJoin(orders, eq(orders.id, pushDevices.orderId))
      .innerJoin(events, eq(events.id, orders.eventId))
      .leftJoin(passes, eq(passes.id, pushDevices.passId))
      .where(
        and(
          eq(events.status, 'cancelled'),
          gt(events.cancelledAt, new Date(Date.now() - 7 * 86_400_000)),
          isNotNull(orders.paidAt),
          // Le billet acheté en revente a sa propre ligne, avec son porteur.
          isNull(orders.resaleId),
          isNull(pushDevices.cancelToldAt),
        ),
      );
    for (const { device, link, pass, event } of list)
      await this.tell(
        device,
        pass?.token ?? link,
        { cancelToldAt: new Date() },
        {
          title: `Annulé : ${event.title}`,
          body: `${event.cancelReason} Vos billets ne permettent plus d’entrer.${pass && !pass.resaleId ? '' : ' Ouvrez votre billet pour suivre le remboursement.'}`,
        },
      );
  }

  private async sweepEvent(id: string) {
    const { event, place } = await this.event(id);
    const { secured, revealAt } = await protectionOf(this.db, event);
    const now = new Date();
    const list = await this.db
      .select({ device: pushDevices, link: orders.token, pass: passes })
      .from(pushDevices)
      .innerJoin(orders, eq(orders.id, pushDevices.orderId))
      .leftJoin(passes, eq(passes.id, pushDevices.passId))
      .where(and(eq(orders.eventId, id), eq(orders.status, 'paid')));
    for (const { device: d, link: orderLink, pass } of list) {
      const link = pass?.token ?? orderLink;
      const moved =
        d.knownStart.getTime() !== event.startsAt.getTime() ||
        d.knownPlace !== place;
      const known = { knownStart: event.startsAt, knownPlace: place };
      if (moved)
        await this.tell(d, link, known, {
          title: `Changement : ${event.title}`,
          body: `Rendez-vous ${when(event.startsAt)}, ${place}. Vos billets restent valables.`,
        });
      if (!d.readyAt)
        await this.tell(
          d,
          link,
          { readyAt: now },
          {
            title: 'Vos billets sont prêts',
            body: `${event.title}, ${when(event.startsAt)}. Retrouvez-les dans l’app.`,
          },
        );
      if (secured && !d.revealedAt && revealAt <= now)
        await this.tell(
          d,
          link,
          { revealedAt: now },
          {
            title: 'Votre QR code est arrivé',
            body: `${event.title} : ouverture des portes à ${event.doorsAt.toISOString().slice(11, 16).replace(':', ' h ')}. Ouvrez votre billet, il marche sans réseau.`,
          },
        );
    }
  }

  /** Noté avant l'envoi, et remis comme avant si Firebase ne répond pas. */
  private async tell(
    d: Device,
    link: string,
    mark: Partial<Device>,
    message: { title: string; body: string },
  ) {
    const mine = eq(pushDevices.id, d.id);
    await this.db.update(pushDevices).set(mark).where(mine);
    // Plus aucun billet ici : tout a été envoyé à d'autres, ou a déjà servi.
    if (!(await this.holds(link))) return;
    const sent = await this.firebase.send(d.token, {
      ...message,
      ticket: keyName(link)!,
    });
    if (sent === 'gone')
      await this.db.delete(pushDevices).where(eq(pushDevices.token, d.token));
    if (sent === 'later')
      await this.db
        .update(pushDevices)
        .set(
          Object.fromEntries(
            Object.keys(mark).map((k) => [k, d[k as keyof Device]]),
          ),
        )
        .where(mine);
  }

  private async holds(link: string) {
    const holder = await holderOf(this.db, link).catch(() => null);
    if (!holder) return false;
    const seats = (await seatsOf(this.db, holder)).filter((s) => !s.sent);
    if (!seats.length) return false;
    const used = await this.db
      .select({ id: checkins.seatId })
      .from(checkins)
      .where(
        and(
          eq(checkins.accepted, true),
          inArray(
            checkins.seatId,
            seats.map((s) => s.seat.id),
          ),
        ),
      );
    return used.length < seats.length;
  }
}
