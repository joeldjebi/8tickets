import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { MailError, Mailer } from '@nestjs/mail';
import { and, asc, count, eq, gt, isNull, or, sql, sum } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import {
  events,
  orders,
  orderSeats,
  ticketTypes,
  waitlist,
} from '../db/schema.js';
import { saleOf } from '../events/sale.js';
import { WaitMail } from '../mail/mails.js';
import { when } from '../orders/ticket-mail.service.js';
import { onOffer } from '../resale/resales.js';
import { FirebaseSender } from '../push/firebase.sender.js';

/** Laisse aux premiers prévenus le temps d'acheter avant d'écrire aux suivants. */
const PAUSE_MS = 30 * 60_000;
const MAX = 500;

/** « Prévenez-moi » : un seul message, quand on peut de nouveau acheter. Rien n'est réservé. */
@Injectable()
export class WaitlistService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Liste d’attente');
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly firebase: FirebaseSender,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), 60_000);
  }
  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  async join(slug: string, email?: string, token?: string) {
    if (!email && !token)
      throw new BadRequestException('Entrez votre adresse e-mail.');
    const [event] = await this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.slug, slug),
          eq(events.status, 'published'),
          gt(events.startsAt, new Date()),
        ),
      );
    if (!event) throw new NotFoundException('Événement introuvable.');
    if (saleOf(event).salesOpen && (await this.left(event.id)) > 0)
      throw new BadRequestException(
        'Il y a des places en ce moment : vous pouvez les choisir tout de suite.',
      );
    const again = { toldAt: null, createdAt: new Date() };
    // Déjà inscrit, on garde son rang ; déjà prévenu, il repart à la fin.
    const where = sql`${waitlist.toldAt} is not null`;
    if (email)
      await this.db
        .insert(waitlist)
        .values({ eventId: event.id, email })
        .onConflictDoUpdate({
          target: [waitlist.eventId, waitlist.email],
          set: again,
          setWhere: where,
        });
    if (token)
      await this.db
        .insert(waitlist)
        .values({ eventId: event.id, pushToken: token })
        .onConflictDoUpdate({
          target: [waitlist.eventId, waitlist.pushToken],
          set: again,
          setWhere: where,
        });
    return { ok: true };
  }

  /** Un seul passage à la fois. */
  run() {
    return (this.running ??= this.sweep()
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.running = undefined)));
  }

  private async left(eventId: string) {
    const [[room], [busy]] = await Promise.all([
      this.db
        .select({ n: sum(ticketTypes.capacity).mapWith(Number) })
        .from(ticketTypes)
        .where(eq(ticketTypes.eventId, eventId)),
      this.db
        .select({ n: count() })
        .from(orderSeats)
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .where(
          and(
            eq(orderSeats.eventId, eventId),
            eq(orderSeats.active, true),
            or(eq(orders.status, 'paid'), gt(orders.expiresAt, new Date())),
          ),
        ),
    ]);
    return (room.n ?? 0) - busy.n;
  }

  private async sweep() {
    const list = await this.db
      .select({
        event: events,
        told: sql<
          string | null
        >`(select max(told_at) from waitlist w where w.event_id = events.id)`,
      })
      .from(events)
      .where(
        and(
          eq(events.status, 'published'),
          gt(events.startsAt, new Date()),
          sql`exists (select 1 from waitlist w where w.event_id = events.id and w.told_at is null)`,
        ),
      );
    for (const { event, told } of list) {
      if (!saleOf(event).salesOpen) continue;
      if (told && Date.now() - new Date(told).getTime() < PAUSE_MS) continue;
      // Un billet remis en vente compte autant qu'une place neuve.
      const left =
        Math.max(0, await this.left(event.id)) +
        (await onOffer(this.db, event)).length;
      if (left <= 0) continue;
      const next = await this.db
        .select()
        .from(waitlist)
        .where(and(eq(waitlist.eventId, event.id), isNull(waitlist.toldAt)))
        .orderBy(asc(waitlist.createdAt))
        .limit(Math.min(left, MAX));
      for (const w of next) await this.tell(event, w);
    }
  }

  private async tell(
    event: typeof events.$inferSelect,
    w: typeof waitlist.$inferSelect,
  ) {
    const mine = eq(waitlist.id, w.id);
    // Réservé avant l'envoi : deux passages n'écrivent pas deux fois.
    await this.db
      .update(waitlist)
      .set({ toldAt: new Date() })
      .where(and(mine, isNull(waitlist.toldAt)));
    let again = false;
    if (w.pushToken) {
      const sent = this.firebase.ready
        ? await this.firebase.send(w.pushToken, {
            title: `Des places pour ${event.title}`,
            body: `${when(event.startsAt)}. Vous pouvez acheter maintenant, premier arrivé, premier servi.`,
            event: event.slug,
            tag: `places-${event.id.slice(0, 8)}`,
          })
        : 'later';
      if (sent === 'gone') await this.db.delete(waitlist).where(mine);
      again = sent === 'later';
    } else
      try {
        await this.mailer.send(WaitMail, {
          to: w.email!,
          data: {
            title: event.title,
            date: when(event.startsAt),
            slug: event.slug,
          },
        });
      } catch (e) {
        this.log.error(`Attente ${w.id} : ${String(e)}`);
        again = !(e instanceof MailError && e.permanent);
      }
    if (again) await this.db.update(waitlist).set({ toldAt: null }).where(mine);
  }
}
