import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { MailError, Mailer } from '@nestjs/mail';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
} from 'drizzle-orm';
import { CancelledMail } from '../mail/mails-gestion.js';
import { DB, type Database } from '../db/db.module.js';
import {
  events,
  guestPasses,
  orders,
  orderSeats,
  passes,
  payments,
  placeCommune,
  placeName,
  resales,
  venues,
} from '../db/schema.js';
import { entranceOf, placeLabel } from '../halls/plan.js';
import { backXof } from './orders.service.js';
import { emailOf, type Holder, holderOf, seatsOf } from '../passes/holder.js';
import { protectionOf } from '../passes/protection.js';
import { type MailedOrder, SecurityMail, TicketsMail } from '../mail/mails.js';

/** On n'écrit plus après une semaine : une panne très longue ne doit pas réveiller de vieux messages. */
const CANCEL_MS = 7 * 86_400_000;
const RETRY_MS = 3_600_000;
/** Un réglage essayé puis remis comme avant n'écrit à personne. */
const CALM_MS = 5 * 60_000;
const date = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Abidjan',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

/** « samedi 16 janvier, 20 h 00 », à l'heure d'Abidjan. */
export const when = (d: Date) =>
  `${date.format(d)}, ${d.toISOString().slice(11, 16).replace(':', ' h ')}`;

/** Envoie les billets à l'acheteur, une seule fois par commande payée. */
@Injectable()
export class TicketMailService implements OnApplicationBootstrap {
  private readonly log = new Logger('Billets par e-mail');
  private running: Promise<void> = Promise.resolve();
  private telling?: Promise<void>;
  private sorry?: Promise<void>;
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
  ) {}

  /** L'acheteur n'attend pas l'envoi : ses billets sont déjà à l'écran. */
  deliver() {
    this.running = this.running
      .then(() => this.sendAll())
      .catch((e) => this.log.error(String(e)));
  }

  /** Attend la fin des envois en cours. */
  async settled() {
    await this.running;
  }
  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      void this.tellSecurity();
      void this.tellCancelled();
    }, 60_000);
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await Promise.all([this.running, this.telling, this.sorry]);
  }

  /** Prévient les clients dont les billets ont changé de type depuis leur dernier e-mail. Un seul passage à la fois. */
  tellSecurity(calm = CALM_MS) {
    return (this.telling ??= this.tellAll(calm)
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.telling = undefined)));
  }

  private async tellAll(calm: number) {
    const changed = await this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.status, 'published'),
          gt(events.startsAt, new Date()),
          lt(events.protectionAt, new Date(Date.now() - calm)),
        ),
      );
    for (const event of changed) {
      const { secured } = await protectionOf(this.db, event);
      const late = and(
        eq(orders.eventId, event.id),
        eq(orders.status, 'paid'),
        ne(orders.securedTold, secured),
      );
      const list = await this.db
        .select({ id: orders.id })
        .from(orders)
        .where(late);
      for (const { id } of list) await this.tellOrder(id, secured);
    }
  }

  /** L'acheteur, et ceux à qui il a envoyé un billet. */
  private async tellOrder(id: string, secured: boolean) {
    // Réservé avant l'envoi, comme pour les billets.
    const [order] = await this.db
      .update(orders)
      .set({ securedTold: secured })
      .where(and(eq(orders.id, id), ne(orders.securedTold, secured)))
      .returning();
    if (!order) return;
    const friends = await this.db
      .select({ pass: passes })
      .from(orderSeats)
      .innerJoin(passes, eq(passes.id, orderSeats.passId))
      .where(eq(orderSeats.orderId, id));
    const holders: Holder[] = [
      { order, pass: null },
      ...friends.map(({ pass }) => ({ order, pass })),
    ];
    let sent = 0,
      again = false;
    for (const h of holders) {
      const to = emailOf(h);
      if (!to) continue;
      try {
        const [data] = await this.describe([h]);
        if (!data) continue; // Tous ses billets sont partis chez d'autres.
        await this.mailer.send(SecurityMail, { to, data });
        sent++;
      } catch (e) {
        this.log.error(`Commande ${id} : ${String(e)}`);
        again ||= !(e instanceof MailError && e.permanent);
      }
    }
    // Rien n'est parti : nouvel essai au passage suivant.
    if (again && !sent)
      await this.db
        .update(orders)
        .set({ securedTold: !secured })
        .where(eq(orders.id, id));
  }

  /** Événements annulés : l'acheteur et ses amis l'apprennent une fois. */
  tellCancelled() {
    return (this.sorry ??= this.sayCancelled()
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.sorry = undefined)));
  }

  private async sayCancelled() {
    const list = await this.db
      .select({ order: orders, event: events })
      .from(orders)
      .innerJoin(events, eq(events.id, orders.eventId))
      .where(
        and(
          eq(events.status, 'cancelled'),
          gt(events.cancelledAt, new Date(Date.now() - CANCEL_MS)),
          eq(orders.status, 'cancelled'),
          isNotNull(orders.paidAt),
          isNull(orders.cancelToldAt),
        ),
      )
      .orderBy(desc(orders.paidAt));
    for (const { order, event } of list) {
      // Réservé avant l'envoi : deux passages n'écrivent pas deux fois.
      const [mine] = await this.db
        .update(orders)
        .set({ cancelToldAt: new Date() })
        .where(and(eq(orders.id, order.id), isNull(orders.cancelToldAt)))
        .returning({ id: orders.id });
      if (!mine) continue;
      const back = await this.db
        .select({ xof: backXof })
        .from(payments)
        .where(
          and(
            eq(payments.orderId, order.id),
            inArray(payments.status, ['refund_due', 'refunded']),
          ),
        );
      const friends = await this.db
        .select({ email: passes.email, token: passes.token })
        .from(orderSeats)
        .innerJoin(passes, eq(passes.id, orderSeats.passId))
        .where(
          // Un billet acheté en revente a sa propre commande, et son propre message.
          and(eq(orderSeats.orderId, order.id), isNull(passes.resaleId)),
        );
      const refundXof = back.reduce((n, p) => n + p.xof, 0);
      // Tous ses billets sont revendus, ou remboursés par l'assurance : cette annulation ne le concerne plus.
      const gone =
        !refundXof &&
        ((await this.db.$count(
          resales,
          and(eq(resales.orderId, order.id), eq(resales.status, 'sold')),
        )) ||
          (await this.db.$count(
            orderSeats,
            and(
              eq(orderSeats.orderId, order.id),
              isNotNull(orderSeats.claimedAt),
            ),
          )));
      const letters = [
        {
          to: gone ? null : order.email,
          token: order.token,
          refundXof: refundXof as number | null,
        },
        ...friends.map((f) => ({
          to: f.email,
          token: f.token,
          refundXof: null,
        })),
      ];
      let sent = 0,
        again = false;
      for (const { to, ...rest } of letters) {
        if (!to) continue;
        try {
          await this.mailer.send(CancelledMail, {
            to,
            data: {
              ...rest,
              title: event.title,
              date: when(event.startsAt),
              reason: event.cancelReason!,
            },
          });
          sent++;
        } catch (e) {
          this.log.error(`Commande ${order.id} : ${String(e)}`);
          again ||= !(e instanceof MailError && e.permanent);
        }
      }
      // Rien n'est parti : nouvel essai au passage suivant.
      if (again && !sent)
        await this.db
          .update(orders)
          .set({ cancelToldAt: null })
          .where(eq(orders.id, order.id));
    }
  }

  private async sendAll() {
    // Réservé avant l'envoi : deux passages simultanés n'écrivent pas deux fois.
    const mine = await this.db
      .update(orders)
      .set({ mailedAt: new Date() })
      .where(
        and(
          inArray(orders.status, ['paid', 'resale']),
          isNotNull(orders.email),
          isNull(orders.mailedAt),
          gt(orders.paidAt, new Date(Date.now() - RETRY_MS)),
        ),
      )
      .returning({ id: orders.id, email: orders.email });
    await Promise.all(
      mine.map(async ({ id, email }) => {
        try {
          const [order] = await this.db
            .select()
            .from(orders)
            .where(eq(orders.id, id));
          const [data] = await this.describe([
            await holderOf(this.db, order.token),
          ]);
          data.gift = !!(await this.db.$count(
            guestPasses,
            eq(guestPasses.orderId, id),
          ));
          await this.mailer.send(TicketsMail, { to: email!, data });
          await this.db
            .update(orders)
            .set({ securedTold: data.reveal !== null })
            .where(eq(orders.id, id));
        } catch (e) {
          this.log.error(`Commande ${id} : ${String(e)}`);
          // Adresse refusée : insister ne sert à rien. Sinon, nouvel essai plus tard.
          if (e instanceof MailError && e.permanent) return;
          await this.db
            .update(orders)
            .set({ mailedAt: null })
            .where(eq(orders.id, id));
        }
      }),
    );
  }

  /** De quoi présenter des billets dans un e-mail, par date. */
  async describe(holders: Holder[]): Promise<MailedOrder[]> {
    const rows = await this.db
      .select({ event: events, venue: placeName, commune: placeCommune })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(
        inArray(
          events.id,
          holders.map((h) => h.order.eventId),
        ),
      );
    const list = await Promise.all(
      holders.map(async (h) => {
        const { event, venue, commune } = rows.find(
          (r) => r.event.id === h.order.eventId,
        )!;
        const [seats, { secured, revealAt }] = await Promise.all([
          seatsOf(this.db, h),
          protectionOf(this.db, event),
        ]);
        return {
          at: event.startsAt,
          token: (h.pass ?? h.order).token,
          title: event.title,
          date: when(event.startsAt),
          place: `${venue}, ${commune}`,
          reveal: secured ? when(revealAt) : null,
          seats: seats
            .filter((s) => !s.sent)
            .map(({ seat: s }) => ({
              label: placeLabel(s.seat).text,
              category: s.category,
              entrance: entranceOf(event, s.seat, s.category),
            })),
        };
      }),
    );
    return list
      .filter((o) => o.seats.length)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
  }
}
