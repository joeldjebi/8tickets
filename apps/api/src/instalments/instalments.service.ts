import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { MailError, Mailer } from '@nestjs/mail';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import {
  events,
  instalmentPlans,
  orders,
  orderSeats,
  payments,
  pushDevices,
  ticketTypes,
} from '../db/schema.js';
import { PlanMail } from '../mail/mails-gestion.js';
import { backXof } from '../orders/orders.service.js';
import { when } from '../orders/ticket-mail.service.js';
import { discreet } from '../passes/masked.js';
import { keyName } from '../passes/seal.js';
import { FirebaseSender } from '../push/firebase.sender.js';
import { type Scope, SellService } from '../sell/sell.service.js';
import {
  alertOf,
  close,
  countBy,
  type Plan,
  planOf,
  soldOut,
  stockOf,
} from './plans.js';
import {
  type Cause,
  daysUntil,
  defaultRules,
  type Mode,
  type Rules,
  setDefaultRules,
} from './rules.js';

type Order = typeof orders.$inferSelect;
type Event = typeof events.$inferSelect;
interface Row {
  order: Order;
  plan: Plan;
  event: Event;
}
interface Message {
  title: string;
  lines: string[];
  button: string;
}

const DAY = 86_400_000;
const LIST = 500;
const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
const s = (n: number) => (n > 1 ? 's' : '');

/** Suit les paiements en plusieurs fois : dates limites, stock, messages. Et leurs réglages. */
@Injectable()
export class InstalmentsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Versements');
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly firebase: FirebaseSender,
    private readonly sell: SellService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), 60_000);
  }
  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  // ---------- Réglages ----------
  rules() {
    return defaultRules(this.db);
  }
  /** Ne touche pas aux paiements commencés : ils gardent les règles acceptées par le client. */
  async setRules(rules: Rules) {
    await setDefaultRules(this.db, check(rules));
    return this.rules();
  }
  /** Règles propres à un événement ; `null` : il suit les règles générales. */
  async setEventRules(id: string, rules: Rules | null) {
    await this.sell.mine(null, id);
    await this.db
      .update(events)
      .set({ instalmentRules: rules && check(rules) })
      .where(eq(events.id, id));
    return this.event(null, id);
  }

  /** Choix de l'organisateur : pour chaque catégorie, sans ou avec place gardée, ou rien. */
  async setModes(scope: Scope, id: string, modes: Record<string, Mode | null>) {
    const event = await this.sell.mine(scope, id);
    const rules = event.instalmentRules ?? (await this.rules());
    if (!rules.allowed && Object.values(modes).some(Boolean))
      throw new BadRequestException(
        'Le paiement en plusieurs fois n’est pas permis pour cet événement. Écrivez à 8Tickets.',
      );
    const types = await this.types(id);
    for (const [name, mode] of Object.entries(modes)) {
      const type = types.find((t) => t.name === name);
      if (!type) throw new BadRequestException(`Catégorie inconnue : ${name}.`);
      if (mode !== null && mode !== 'free' && mode !== 'reserved')
        throw new BadRequestException('Choisissez une des propositions.');
      if (mode && type.priceXof < rules.minPriceXof)
        throw new BadRequestException(
          `« ${name} » coûte moins de ${francs(rules.minPriceXof)} : le paiement en plusieurs fois n’est pas possible.`,
        );
    }
    await this.db.transaction(async (tx) => {
      for (const [name, mode] of Object.entries(modes))
        await tx
          .update(ticketTypes)
          .set({ instalments: mode })
          .where(and(eq(ticketTypes.eventId, id), eq(ticketTypes.name, name)));
    });
    return this.event(scope, id);
  }

  private types(id: string) {
    return this.db
      .select()
      .from(ticketTypes)
      .where(eq(ticketTypes.eventId, id))
      .orderBy(asc(ticketTypes.position));
  }

  /** Tout ce que montre l'onglet « Plusieurs fois » d'un événement. */
  async event(scope: Scope, id: string) {
    const event = await this.sell.mine(scope, id);
    const [general, types, follow] = await Promise.all([
      this.rules(),
      this.types(id),
      this.follow({ event: id, hide: scope !== null }),
    ]);
    const rules = event.instalmentRules ?? general;
    return {
      rules,
      own: !!event.instalmentRules,
      deadline: new Date(event.startsAt.getTime() - rules.deadlineDays * DAY),
      categories: types.map((t) => ({
        name: t.name,
        priceXof: t.priceXof,
        mode: t.instalments,
        possible: t.priceXof >= rules.minPriceXof,
      })),
      ...follow,
    };
  }

  /** Suivi des paiements en cours et finis. `hide` : coordonnées masquées pour un organisateur. */
  async follow(f: { event?: string; org?: string; hide?: boolean }) {
    const where = sql`i.started_at is not null
      ${f.event ? sql`and o.event_id = ${f.event}` : sql``}
      ${f.org ? sql`and e.organization_id = ${f.org}` : sql``}`;
    const from = sql`from instalment_plans i
      join orders o on o.id = i.order_id
      join events e on e.id = o.event_id
      join organizations g on g.id = e.organization_id where ${where}`;
    const iso = (c: string) =>
      sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
    const [totals, list] = await Promise.all([
      this.db.execute<Record<string, number>>(sql`
        select count(*) filter (where o.status = 'plan')::int as running,
               count(*) filter (where o.status = 'paid')::int as finished,
               count(*) filter (where i.closed_as is not null)::int as stopped,
               coalesce(sum(i.paid_xof) filter (where o.status = 'plan'), 0)::float8 as "heldXof",
               coalesce(sum(o.total_xof - i.paid_xof) filter (where o.status = 'plan'), 0)::float8 as "leftXof"
          ${from}`),
      this.db.execute<{ phone: string | null; email: string | null }>(sql`
        select o.id, e.id as "eventId", e.title as event, g.name as organization,
               o.phone, o.email, i.mode, i.closed_as as "closedAs", o.status,
               i.paid_xof as "paidXof", o.total_xof as "totalXof",
               ${iso('i.deadline')} as deadline, ${iso('i.started_at')} as "startedAt",
               (i.postponed_at is not null) as postponed,
               (select count(*)::int from payments p where p.order_id = o.id and p.instalment
                   and (p.status = 'succeeded' or p.refund_xof is not null)) as payments,
               (i.rules->>'maxPayments')::int as "maxPayments",
               (select string_agg(n || ' × ' || category, ', ') from (
                  select category, count(*) as n from order_seats
                   where order_id = o.id group by category order by category) c) as places
          ${from} order by (o.status = 'plan') desc, i.deadline, i.started_at desc limit ${LIST}`),
    ]);
    return {
      totals: totals.rows[0],
      list: f.hide ? list.rows.map(discreet) : list.rows,
    };
  }

  // ---------- Chaque minute ----------
  /** Un seul passage à la fois. */
  run() {
    return (this.running ??= this.sweep()
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.running = undefined)));
  }

  private async sweep() {
    await this.releaseHolds();
    for (const { order } of await this.rows(
      and(eq(orders.status, 'plan'), lt(orders.expiresAt, new Date())),
    ))
      await this.stop(order.id, (plan, now) =>
        now.expiresAt < new Date()
          ? // Reporté et sans réponse : on ne lui reproche pas la date limite.
            plan.postponedAt
            ? 'postponed'
            : 'late'
          : null,
      );
    const open = await this.rows(eq(orders.status, 'plan'));
    for (const id of new Set(open.map((r) => r.event.id)))
      await this.watch(open.filter((r) => r.event.id === id));
    await this.tellClosed();
  }

  private rows(where: ReturnType<typeof and>) {
    return this.db
      .select({ order: orders, plan: instalmentPlans, event: events })
      .from(instalmentPlans)
      .innerJoin(orders, eq(orders.id, instalmentPlans.orderId))
      .innerJoin(events, eq(events.id, orders.eventId))
      .where(where)
      .orderBy(asc(instalmentPlans.startedAt)) as Promise<Row[]>;
  }

  /** Dernier versement abandonné : les places retenues repartent en vente. */
  private async releaseHolds() {
    await this.db.transaction(async (tx) => {
      const gone = await tx
        .select({ id: orders.id })
        .from(orders)
        .innerJoin(instalmentPlans, eq(instalmentPlans.orderId, orders.id))
        .where(
          and(
            eq(orders.status, 'plan'),
            eq(instalmentPlans.mode, 'free'),
            lt(instalmentPlans.holdUntil, new Date()),
          ),
        )
        .for('update', { of: orders, skipLocked: true });
      if (!gone.length) return;
      const ids = gone.map((o) => o.id);
      await tx
        .update(orderSeats)
        .set({ active: false })
        .where(inArray(orderSeats.orderId, ids));
      await tx
        .update(instalmentPlans)
        .set({ holdUntil: null })
        .where(inArray(instalmentPlans.orderId, ids));
    });
  }

  /** Relit la commande sous verrou : un versement a pu arriver entre-temps. */
  private stop(id: string, why: (plan: Plan, order: Order) => Cause | null) {
    return this.db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, id), eq(orders.status, 'plan')))
        .for('update');
      const plan = order && (await planOf(tx, id));
      const cause = plan && !plan.closedAt ? why(plan, order) : null;
      if (!plan || !cause) return false;
      await close(tx, order, plan, cause);
      return true;
    });
  }

  private async watch(list: Row[]) {
    const { event } = list[0];
    const seats = await this.db
      .select()
      .from(orderSeats)
      .where(
        inArray(
          orderSeats.orderId,
          list.map((r) => r.order.id),
        ),
      );
    const stock = await stockOf(this.db, event);
    for (const row of list) {
      const { order, plan } = row;
      const mine = seats.filter((x) => x.orderId === order.id);
      const held = mine.every((x) => x.active);
      if (plan.mode === 'free' && !held && soldOut(stock, mine)) {
        await this.stop(order.id, () => 'soldout');
        continue;
      }
      if (plan.postponedAt && !plan.postponeToldAt) {
        await this.tell(
          row,
          { postponeToldAt: new Date() },
          {
            title: `Changement : ${event.title}`,
            lines: [
              `Nouveau rendez-vous : ${when(event.startsAt)}.`,
              `Vous pouvez garder vos versements, ou être remboursé. Vous avez jusqu’au ${when(plan.deadline)}.`,
            ],
            button: 'Choisir',
          },
        );
        continue;
      }
      if (plan.toldPaidXof !== plan.paidXof)
        await this.tell(
          row,
          { toldPaidXof: plan.paidXof },
          {
            title: `Versement reçu : ${event.title}`,
            lines: [
              this.progress(row),
              `Payez le reste avant le ${when(plan.deadline)}.`,
              plan.mode === 'reserved'
                ? `Votre place est gardée jusqu’à cette date.`
                : `Votre place n’est pas réservée : ${this.remaining(stock, mine)}. Nous vous prévenons quand les billets s’épuisent.`,
            ],
            button: 'Suivre mon paiement',
          },
        );
      if (plan.mode === 'free') await this.alert(row, stock, mine);
      await this.remind(row, stock, mine);
    }
  }

  private progress({ order, plan }: Row) {
    return `Vous avez payé ${francs(plan.paidXof)} sur ${francs(order.totalXof)}. Il reste ${francs(order.totalXof - plan.paidXof)}.`;
  }
  private remaining(
    stock: Awaited<ReturnType<typeof stockOf>>,
    seats: { category: string }[],
  ) {
    return [...countBy(seats).keys()]
      .map((category) => {
        const n = Math.max(
          0,
          stock.find((x) => x.category === category)?.left ?? 0,
        );
        return `il reste ${n} billet${s(n)} « ${category} »`;
      })
      .join(', ');
  }

  /** Les billets s'épuisent : un message par palier, pas plus que permis par jour, sauf urgence. */
  private async alert(
    row: Row,
    stock: Awaited<ReturnType<typeof stockOf>>,
    seats: { category: string }[],
  ) {
    const { plan, event } = row;
    const { level, percent } = alertOf(plan.rules, stock, seats);
    if (level >= plan.toldLevel) return;
    const urgent = percent <= plan.rules.alertUrgent;
    const pause = plan.rules.alertsPerDay
      ? DAY / plan.rules.alertsPerDay
      : Infinity;
    if (
      !urgent &&
      Date.now() - (plan.stockToldAt?.getTime() ?? -Infinity) < pause
    )
      return;
    await this.tell(
      row,
      { toldLevel: level, stockToldAt: new Date() },
      {
        title: urgent
          ? `Derniers billets : ${event.title}`
          : `Les billets partent : ${event.title}`,
        lines: [
          `${cap(this.remaining(stock, seats))}.`,
          `${this.progress(row)} Votre place n’est pas réservée : payez le reste pour avoir votre billet.`,
        ],
        button: 'Payer le reste',
      },
    );
  }

  private async remind(
    row: Row,
    stock: Awaited<ReturnType<typeof stockOf>>,
    seats: { category: string }[],
  ) {
    const { plan, event } = row;
    const left = daysUntil(plan.deadline);
    if (left <= 0) return;
    const due = plan.rules.reminders.filter(
      (d) => left <= d && d < (plan.toldDays ?? Infinity),
    );
    if (!due.length) return;
    const days = Math.max(1, Math.ceil(left));
    await this.tell(
      row,
      { toldDays: Math.min(...due) },
      {
        title: `Plus que ${days} jour${s(days)} pour payer : ${event.title}`,
        lines: [
          this.progress(row),
          `Date limite : ${when(plan.deadline)}.`,
          plan.mode === 'reserved'
            ? 'Après cette date, votre place sera remise en vente.'
            : `Votre place n’est pas réservée : ${this.remaining(stock, seats)}.`,
        ],
        button: 'Payer le reste',
      },
    );
  }

  private async tellClosed() {
    const list = await this.rows(
      and(
        gt(instalmentPlans.closedAt, new Date(Date.now() - 7 * DAY)),
        isNull(instalmentPlans.closeToldAt),
      ),
    );
    for (const row of list) {
      const { plan, order, event } = row;
      const [back] = await this.db
        .select({
          xof: sql<number>`coalesce(sum(${backXof}), 0)`.mapWith(Number),
        })
        .from(payments)
        .where(
          and(
            eq(payments.orderId, order.id),
            inArray(payments.status, ['refund_due', 'refunded']),
          ),
        );
      const title: Record<Cause, string> = {
        cancelled: `Annulé : ${event.title}`,
        postponed: `Paiement arrêté : ${event.title}`,
        soldout: `Complet : ${event.title}`,
        late: `Date limite passée : ${event.title}`,
        quit: `Paiement arrêté : ${event.title}`,
      };
      const why: Record<Cause, string> = {
        cancelled: event.cancelReason ?? 'L’événement est annulé.',
        postponed: 'Votre paiement en plusieurs fois est arrêté.',
        soldout:
          'Il n’y a plus assez de billets : votre paiement en plusieurs fois est arrêté.',
        late: 'Le reste n’a pas été payé à temps : votre paiement en plusieurs fois est arrêté.',
        quit: 'Votre paiement en plusieurs fois est arrêté, comme demandé.',
      };
      await this.tell(
        row,
        { closeToldAt: new Date() },
        {
          title: title[plan.closedAs!],
          lines: [
            why[plan.closedAs!],
            back.xof
              ? `Nous vous rendons ${francs(back.xof)} sur le numéro qui a payé.`
              : 'Selon les conditions acceptées, il n’y a rien à vous rendre.',
          ],
          button: 'Voir le détail',
        },
      );
    }
  }

  /** Téléphones et e-mail. Noté avant l'envoi, et remis comme avant si rien n'est parti. */
  private async tell({ order, plan }: Row, mark: Partial<Plan>, m: Message) {
    const mine = eq(instalmentPlans.orderId, order.id);
    await this.db.update(instalmentPlans).set(mark).where(mine);
    let sent = 0,
      again = false;
    if (this.firebase.ready) {
      const devices = await this.db
        .select()
        .from(pushDevices)
        .where(
          and(eq(pushDevices.orderId, order.id), isNull(pushDevices.passId)),
        )
        .orderBy(desc(pushDevices.createdAt));
      for (const d of devices) {
        const done = await this.firebase.send(d.token, {
          title: m.title,
          body: m.lines.join(' '),
          ticket: keyName(order.token)!,
        });
        if (done === 'ok') sent++;
        if (done === 'later') again = true;
        if (done === 'gone')
          await this.db
            .delete(pushDevices)
            .where(eq(pushDevices.token, d.token));
      }
    }
    if (order.email)
      try {
        await this.mailer.send(PlanMail, {
          to: order.email,
          data: { ...m, token: order.token },
        });
        sent++;
      } catch (e) {
        this.log.error(`Commande ${order.id} : ${String(e)}`);
        again ||= !(e instanceof MailError && e.permanent);
      }
    if (again && !sent)
      await this.db
        .update(instalmentPlans)
        .set(
          Object.fromEntries(
            Object.keys(mark).map((k) => [k, plan[k as keyof Plan]]),
          ),
        )
        .where(mine);
  }
}

const cap = (text: string) => text[0].toUpperCase() + text.slice(1);

/** Des règles qui se contredisent sont refusées avant d'être enregistrées. */
function check(r: Rules): Rules {
  if (r.alertUrgent > r.alertFrom)
    throw new BadRequestException(
      'L’alerte urgente doit être sous le pourcentage de départ des alertes.',
    );
  if (r.alertStep > r.alertFrom)
    throw new BadRequestException(
      'Le pas des alertes doit être plus petit que leur départ.',
    );
  return { ...r, reminders: [...new Set(r.reminders)].sort((a, b) => b - a) };
}
