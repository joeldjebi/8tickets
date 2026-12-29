import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import {
  checkins,
  events,
  orders,
  orderSeats,
  passes,
  pushDevices,
  reviews,
} from '../db/schema.js';
import { holderOf, type Holder, seatsOf } from '../passes/holder.js';
import { keyName } from '../passes/seal.js';
import { FirebaseSender } from '../push/firebase.sender.js';
import type { ReviewDto, ReviewQuery } from './reviews.dto.js';
import { ReviewMail } from './review.mail.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** L'heure de fin n'est pas connue : on attend quatre heures après le début. */
const AFTER = 4 * HOUR;
/** Ensuite, plus rien ne change : les organisateurs comptent sur des notes stables. */
const UNTIL = 60 * DAY;
/** Demande envoyée entre 9 h et 20 h, à Abidjan, dans les trois jours. */
const ASK_FROM = 9;
const ASK_TO = 20;
const ASK_WITHIN = 3 * DAY;
const PAGE = 30;
type Event = Pick<typeof events.$inferSelect, 'id' | 'startsAt' | 'status'>;

/** Avis des spectateurs, une fois l'événement terminé. */
@Injectable()
export class ReviewsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Avis');
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly firebase: FirebaseSender,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), 10 * 60_000);
  }
  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  // ---------- Spectateur ----------
  /** `soon` : pas encore fini ; `open` ; `closed` : trop tard ; `absent` : son billet n'a pas servi. */
  async read(token: string) {
    const holder = await holderOf(this.db, token);
    const event = await this.eventOf(holder);
    const [mine] = await this.db.select().from(reviews).where(own(holder));
    return {
      event: event.title,
      state: await this.state(holder, event),
      from: new Date(event.startsAt.getTime() + AFTER),
      until: new Date(event.startsAt.getTime() + UNTIL),
      review: mine
        ? {
            rating: mine.rating,
            comment: mine.comment,
            updatedAt: mine.updatedAt,
          }
        : null,
    };
  }

  /** Le premier envoi crée l'avis, les suivants le remplacent. */
  async write(token: string, { rating, comment }: ReviewDto) {
    const holder = await holderOf(this.db, token);
    const event = await this.eventOf(holder);
    const state = await this.state(holder, event);
    if (state !== 'open')
      throw new ConflictException(
        {
          soon: 'Vous pourrez donner votre avis après l’événement.',
          closed: 'Il est trop tard pour donner ou changer cet avis.',
          absent: 'Seules les personnes venues peuvent donner leur avis.',
        }[state],
      );
    const set = { rating, comment: comment || null, updatedAt: new Date() };
    await this.db
      .insert(reviews)
      .values({
        ...set,
        eventId: event.id,
        orderId: holder.order.id,
        passId: holder.pass?.id ?? null,
      })
      .onConflictDoUpdate({ target: [reviews.orderId, reviews.passId], set });
    return this.read(token);
  }

  private async eventOf({ order }: Holder) {
    const [event] = await this.db
      .select({
        id: events.id,
        title: events.title,
        startsAt: events.startsAt,
        status: events.status,
      })
      .from(events)
      .where(eq(events.id, order.eventId));
    return event;
  }

  private async state(holder: Holder, event: Event) {
    if (holder.order.status !== 'paid' || event.status !== 'published')
      return 'absent';
    const since = Date.now() - event.startsAt.getTime();
    if (since < AFTER) return 'soon';
    // Un billet envoyé à un ami est à lui, et l'avis aussi.
    const seats = (await seatsOf(this.db, holder)).filter((s) => !s.sent);
    if (!seats.length) return 'absent';
    const [came] = await this.db
      .select({ id: checkins.id })
      .from(checkins)
      .where(
        and(
          eq(checkins.accepted, true),
          inArray(
            checkins.seatId,
            seats.map((s) => s.seat.id),
          ),
        ),
      )
      .limit(1);
    // Sans contrôle à l'entrée, avoir payé suffit.
    if (!came && (await this.scanned(event.id))) return 'absent';
    return since < UNTIL ? 'open' : 'closed';
  }

  private async scanned(eventId: string) {
    const [one] = await this.db
      .select({ id: checkins.id })
      .from(checkins)
      .innerJoin(orderSeats, eq(orderSeats.id, checkins.seatId))
      .where(and(eq(orderSeats.eventId, eventId), eq(checkins.accepted, true)))
      .limit(1);
    return !!one;
  }

  // ---------- Gestion ----------
  /** `boss` : le super admin voit aussi les avis masqués et qui les a écrits. */
  async list(q: ReviewQuery, boss: boolean) {
    const page = q.page ?? 1;
    const hidden = boss && q.view === 'hidden';
    const scope = sql`
      from reviews r join events e on e.id = r.event_id
      join organizations g on g.id = e.organization_id
      join orders o on o.id = r.order_id
      left join passes p on p.id = r.pass_id
     where o.status = 'paid'
       ${q.org ? sql`and e.organization_id = ${q.org}` : sql``}
       ${q.event ? sql`and e.id = ${q.event}` : sql``}`;
    const shown = sql`${scope} and r.hidden_at is ${hidden ? sql`not null` : sql`null`}
       ${q.rating ? sql`and r.rating = ${q.rating}` : sql``}`;
    const [list, [{ total }], notes, [{ masked }]] = await Promise.all([
      this.rows(sql`
        select r.id, r.rating, r.comment, e.id as "eventId", e.title as event, g.name as organization,
               to_char(r.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "updatedAt",
               (select string_agg(distinct s.category, ', ') from order_seats s
                 where s.order_id = o.id and s.pass_id is not distinct from r.pass_id) as category
               ${boss ? sql`, case when p.id is null then coalesce(o.email, o.phone) else p.email end as author, r.hidden_at is not null as hidden` : sql``}
          ${shown} order by r.updated_at desc, r.id limit ${PAGE} offset ${(page - 1) * PAGE}`),
      this.rows(sql`select count(*)::int as total ${shown}`),
      // La moyenne porte sur les avis visibles, sans le filtre par note.
      this.rows(sql`
        select n as rating, count(x.id)::int as count from generate_series(1, 5) n
          left join (select r.id, r.rating ${scope} and r.hidden_at is null) x on x.rating = n
         group by n order by n desc`),
      this.rows(
        sql`select count(*)::int as masked ${scope} and r.hidden_at is not null`,
      ),
    ]);
    const count = notes.reduce((n, r) => n + r.count, 0);
    return {
      list,
      count,
      average: count
        ? Math.round(
            (notes.reduce((n, r) => n + r.count * r.rating, 0) / count) * 10,
          ) / 10
        : null,
      notes,
      ...(boss && { hidden: masked as number }),
      page,
      total: total as number,
      pages: Math.max(1, Math.ceil(total / PAGE)),
    };
  }

  async hide(id: string, hide: boolean) {
    const [done] = await this.db
      .update(reviews)
      .set({ hiddenAt: hide ? new Date() : null })
      .where(eq(reviews.id, id))
      .returning({ eventId: reviews.eventId });
    if (!done) throw new NotFoundException('Avis introuvable.');
    return done;
  }

  private async rows(query: SQL): Promise<Record<string, any>[]> {
    return (await this.db.execute(query)).rows;
  }

  // ---------- Demande d'avis ----------
  /** Un seul passage à la fois. */
  run() {
    return (this.running ??= this.ask()
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.running = undefined)));
  }

  private async ask() {
    const now = new Date();
    if (now.getUTCHours() < ASK_FROM || now.getUTCHours() >= ASK_TO) return;
    // Le lendemain au plus tôt : personne n'est dérangé pendant la nuit de l'événement.
    const list = await this.db
      .select({ id: orders.id })
      .from(orders)
      .innerJoin(events, eq(events.id, orders.eventId))
      .where(
        and(
          eq(orders.status, 'paid'),
          eq(events.status, 'published'),
          isNull(orders.reviewAskedAt),
          sql`${events.startsAt} < ${new Date(now.getTime() - AFTER).toISOString()}::timestamptz`,
          sql`${events.startsAt} > ${new Date(now.getTime() - ASK_WITHIN).toISOString()}::timestamptz`,
          sql`(${events.startsAt} at time zone 'UTC')::date < (now() at time zone 'UTC')::date`,
        ),
      )
      .limit(500);
    for (const { id } of list) await this.askOrder(id);
  }

  private async askOrder(id: string) {
    // Réservé avant l'envoi : deux passages n'écrivent pas deux fois.
    const [order] = await this.db
      .update(orders)
      .set({ reviewAskedAt: new Date() })
      .where(and(eq(orders.id, id), isNull(orders.reviewAskedAt)))
      .returning();
    if (!order) return;
    try {
      const holder: Holder = { order, pass: null };
      const event = await this.eventOf(holder);
      const friends = await this.db
        .select({ pass: passes })
        .from(orderSeats)
        .innerJoin(passes, eq(passes.id, orderSeats.passId))
        .where(eq(orderSeats.orderId, id));
      for (const h of [
        holder,
        ...friends.map(({ pass }) => ({ order, pass })),
      ]) {
        const [done] = await this.db
          .select({ id: reviews.id })
          .from(reviews)
          .where(own(h));
        if (!done && (await this.state(h, event)) === 'open')
          await this.askHolder(h, event.title);
      }
    } catch (e) {
      this.log.error(`Commande ${id} : ${String(e)}`);
    }
  }

  /** Une notification si l'app est là, sinon un e-mail. Jamais les deux. */
  private async askHolder({ order, pass }: Holder, title: string) {
    const token = (pass ?? order).token;
    const devices = this.firebase.ready
      ? await this.db
          .select()
          .from(pushDevices)
          .where(
            and(
              eq(pushDevices.orderId, order.id),
              pass
                ? eq(pushDevices.passId, pass.id)
                : isNull(pushDevices.passId),
            ),
          )
      : [];
    for (const d of devices) {
      const sent = await this.firebase.send(d.token, {
        title: `Comment était ${title} ?`,
        body: 'Donnez votre avis en une minute, depuis votre billet.',
        ticket: keyName(token)!,
      });
      if (sent === 'ok') return;
    }
    const to = pass ? pass.email : order.email;
    if (to) await this.mailer.send(ReviewMail, { to, data: { title, token } });
  }
}

const own = ({ order, pass }: Holder) =>
  and(
    eq(reviews.orderId, order.id),
    pass ? eq(reviews.passId, pass.id) : isNull(reviews.passId),
  );
