import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { MailError, Mailer } from '@nestjs/mail';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { DB, type Database, type Tx } from '../db/db.module.js';
import {
  events,
  orders,
  orderSeats,
  pushDevices,
  resales,
  users,
} from '../db/schema.js';
import { placeLabel } from '../halls/plan.js';
import { PlanMail, ResaleAskMail } from '../mail/mails-gestion.js';
import { type Holder, holderOf, owns } from '../passes/holder.js';
import { checkSigned } from '../passes/passes.service.js';
import { protectionOf } from '../passes/protection.js';
import { keyName, refOf } from '../passes/seal.js';
import { FirebaseSender } from '../push/firebase.sender.js';
import { type Scope, SellService } from '../sell/sell.service.js';
import type { ResellDto } from './resale.dto.js';
import {
  closingOf,
  resaleRules,
  type ResaleRules,
  setResaleRules,
} from './resale.rules.js';
import {
  askResale,
  beingBought,
  lockIdle,
  type Resale,
  usedSeats,
} from './resales.js';

const WEEK = 7 * 86_400_000;
const LIST = 500;
const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
const LATE = 'Les reventes sont terminées pour cet événement.';

/** Revente d'un billet par son acheteur : demandes, accord du super admin, suivi et messages. */
@Injectable()
export class ResalesService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Reventes');
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly firebase: FirebaseSender,
    private readonly sell: SellService,
    private readonly audit: AuditService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), 60_000);
  }
  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  // ---------- Le vendeur ----------
  async ask(token: string, dto: ResellDto) {
    const holder = await holderOf(this.db, token);
    if (holder.pass)
      throw new BadRequestException(
        holder.pass.resaleId
          ? 'Ce billet vient déjà d’une revente : il ne peut pas être revendu.'
          : 'Seule la personne qui a payé ce billet peut le revendre.',
      );
    const [event] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, holder.order.eventId));
    // Le billet quitterait son propriétaire : son téléphone doit le demander lui-même.
    if ((await protectionOf(this.db, event)).secured)
      checkSigned(holder, dto, `8tickets/revente/${dto.ref}/${dto.at}`);
    const { resale, seat } = await this.db.transaction(async (tx) => {
      const seat = await this.seat(tx, holder, dto.ref);
      return { resale: await askResale(tx, holder.order, seat, event), seat };
    });
    if (resale.status === 'requested')
      void this.askTeam(event.title, seat.seat, resale);
    else void this.run();
  }

  /** Le vendeur garde finalement son billet. */
  async withdraw(token: string, ref: string) {
    const holder = await holderOf(this.db, token);
    await this.db.transaction(async (tx) => {
      const [found] = await tx
        .select({ id: resales.id, seatId: resales.seatId })
        .from(resales)
        .where(
          and(
            eq(resales.orderId, holder.order.id),
            inArray(resales.status, ['requested', 'listed']),
          ),
        )
        .then((l) => l.filter((r) => refOf(r.seatId) === ref));
      if (!found || holder.pass)
        throw new NotFoundException('Ce billet n’est pas en revente.');
      await lockIdle(tx, found.id);
      await this.change(tx, found.id, { status: 'withdrawn' });
    });
  }

  private async seat(tx: Tx, holder: Holder, ref: string) {
    const seats = await tx
      .select()
      .from(orderSeats)
      .where(eq(orderSeats.orderId, holder.order.id))
      .orderBy(asc(orderSeats.id))
      .for('update');
    const seat = seats.find((s) => refOf(s.id) === ref);
    if (!seat || !seat.active)
      throw new NotFoundException('Billet introuvable.');
    if (!owns(holder, seat))
      throw new ConflictException('Ce billet a déjà été envoyé.');
    if ((await usedSeats(tx, [seat.id])).size)
      throw new ConflictException('Ce billet a déjà servi à l’entrée.');
    return seat;
  }

  private change(tx: Tx | Database, id: string, set: Partial<Resale>) {
    return tx
      .update(resales)
      .set({ changedAt: new Date(), ...set })
      .where(eq(resales.id, id));
  }

  // ---------- Le super admin ----------
  async setRules(rules: ResaleRules) {
    await setResaleRules(this.db, rules);
    return resaleRules(this.db);
  }

  async overview(event?: string) {
    const iso = (c: string) =>
      sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
    const [rules, { rows }] = await Promise.all([
      resaleRules(this.db),
      this.db.execute<{
        id: string;
        status: Resale['status'];
        seat: string;
        place: string;
        priceXof: number;
        markupXof: number;
        organizerXof: number;
        backXof: number;
        feeXof: number;
      }>(sql`
        select r.id, r.status, r.reason, r.price_xof as "priceXof", r.markup_xof as "markupXof",
               (r.price_xof + r.markup_xof) as "totalXof", r.fee_xof as "feeXof",
               r.back_xof as "backXof", r.organizer_xof as "organizerXof",
               ${iso('r.created_at')} as "askedAt", ${iso('r.changed_at')} as "changedAt",
               ${iso('r.refunded_at')} as "refundedAt",
               s.seat, s.category, o.phone, o.email,
               e.id as "eventId", e.title as event, ${iso('e.starts_at')} as "startsAt",
               exists (select 1 from orders b where b.resale_id = r.id
                         and b.status = 'pending' and b.expires_at > now()) as buying
          from resales r
          join order_seats s on s.id = r.seat_id
          join orders o on o.id = r.order_id
          join events e on e.id = r.event_id
         where true ${event ? sql`and r.event_id = ${event}` : sql``}
         order by (r.status = 'requested') desc,
                  case when r.status = 'requested' then r.created_at end,
                  r.changed_at desc
         limit ${LIST}`),
    ]);
    const list = rows.map((r) => ({ ...r, place: placeLabel(r.seat).text }));
    const [totals] = (
      await this.db.execute<Record<string, number>>(sql`
        select count(*) filter (where status = 'requested')::int as requested,
               count(*) filter (where status = 'listed')::int as listed,
               count(*) filter (where status = 'sold')::int as sold,
               coalesce(sum(markup_xof - organizer_xof) filter (where status = 'sold'), 0)::float8 as "earnedXof",
               coalesce(sum(back_xof) filter (where status = 'sold' and refunded_at is null), 0)::float8 as "toPayXof"
          from resales where true ${event ? sql`and event_id = ${event}` : sql``}`)
    ).rows;
    return { rules, totals, list };
  }

  /** Accord donné : le billet devient public. */
  async confirm(user: CurrentUser, id: string) {
    const resale = await this.db.transaction(async (tx) => {
      const resale = await lockIdle(tx, id);
      if (resale.status !== 'requested')
        throw new ConflictException('Cette revente est déjà confirmée.');
      const event = await this.eventOf(tx, resale.eventId);
      const rules = await resaleRules(tx);
      if (
        event.status !== 'published' ||
        closingOf(rules, event.startsAt) <= new Date()
      )
        throw new BadRequestException(LATE);
      if ((await usedSeats(tx, [resale.seatId])).size)
        throw new ConflictException('Ce billet a déjà servi à l’entrée.');
      await this.change(tx, id, { status: 'listed', decidedBy: user.id });
      return resale;
    });
    await this.note(user, resale, 'Revente confirmée');
    void this.run();
  }

  /** Refusée, ou retirée de la vente : le client garde son billet et sait pourquoi. */
  async refuse(user: CurrentUser, id: string, reason: string) {
    const resale = await this.db.transaction(async (tx) => {
      const resale = await lockIdle(tx, id);
      await this.change(tx, id, {
        status: 'refused',
        reason,
        decidedBy: user.id,
      });
      return resale;
    });
    await this.note(
      user,
      resale,
      resale.status === 'listed' ? 'Revente arrêtée' : 'Revente refusée',
      reason,
    );
    void this.run();
  }

  private async note(
    user: CurrentUser,
    r: Resale,
    action: string,
    reason?: string,
  ) {
    await this.audit.write(user, {
      topic: 'argent',
      action,
      eventId: r.eventId,
      organizationId: await this.audit.organization(r.eventId),
      changes: [
        {
          what: 'Billet',
          before: null,
          after: `${francs(r.priceXof)}, revendu ${francs(r.priceXof + r.markupXof)}`,
        },
        ...(reason ? [{ what: 'Motif', before: null, after: reason }] : []),
      ],
    });
  }

  // ---------- L'événement ----------
  /** Ce que montre la page d'un événement : réglage, et chiffres sans aucun nom. */
  async event(scope: Scope, id: string) {
    const event = await this.sell.mine(scope, id);
    const rules = await resaleRules(this.db);
    const [n] = (
      await this.db.execute<Record<string, number>>(sql`
        select count(*) filter (where status = 'requested')::int as requested,
               count(*) filter (where status = 'listed')::int as listed,
               count(*) filter (where status = 'sold')::int as sold,
               coalesce(sum(organizer_xof) filter (where status = 'sold'), 0)::float8 as "organizerXof"
          from resales where event_id = ${id}`)
    ).rows;
    return {
      /** Ouvert en général par le super admin : sans cela, le bouton ne sert à rien. */
      allowed: rules.on && !event.resaleBlocked,
      general: rules.on,
      on: event.resale,
      markupPercent: rules.markupPercent,
      organizerPercent: rules.organizerPercent,
      closeHours: rules.closeHours,
      soldOutOnly: rules.soldOutOnly,
      ...n,
    };
  }

  /** Coupée par le super admin, l'organisateur ne peut pas la rouvrir. */
  async setEvent(scope: Scope, id: string, on: boolean) {
    const event = await this.sell.mine(scope, id);
    if (scope && on) {
      const { on: general } = await resaleRules(this.db);
      if (!general || event.resaleBlocked)
        throw new BadRequestException(
          'La revente n’est pas permise pour cet événement. Écrivez à 8Tickets.',
        );
    }
    await this.db
      .update(events)
      .set({ resale: on, ...(scope ? {} : { resaleBlocked: !on }) })
      .where(eq(events.id, id));
    return this.event(scope, id);
  }

  private async eventOf(db: Database | Tx, id: string) {
    const [event] = await db.select().from(events).where(eq(events.id, id));
    return event;
  }

  // ---------- Chaque minute ----------
  /** Un seul passage à la fois. */
  run() {
    return (this.running ??= this.sweep()
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.running = undefined)));
  }

  private async sweep() {
    const open = await this.db
      .select({ resale: resales, event: events })
      .from(resales)
      .innerJoin(events, eq(events.id, resales.eventId))
      .where(inArray(resales.status, ['requested', 'listed']));
    const rules = await resaleRules(this.db);
    const used = await usedSeats(
      this.db,
      open.map((r) => r.resale.seatId),
    );
    const busy = await beingBought(
      this.db,
      open.map((r) => r.resale.id),
    );
    for (const { resale, event } of open) {
      if (busy.has(resale.id)) continue;
      const why = used.has(resale.seatId)
        ? 'Le billet a servi à l’entrée.'
        : closingOf(rules, event.startsAt) <= new Date()
          ? LATE
          : null;
      if (!why) continue;
      await this.db
        .transaction(async (tx) => {
          await lockIdle(tx, resale.id);
          await this.change(tx, resale.id, { status: 'closed', reason: why });
        })
        // Quelqu'un vient de le prendre, ou le vendeur de le retirer.
        .catch((e) => this.log.warn(String(e)));
    }
    await this.tellAll();
  }

  private async tellAll() {
    const list = await this.db
      .select({
        resale: resales,
        order: orders,
        event: events,
        seat: orderSeats.seat,
      })
      .from(resales)
      .innerJoin(orders, eq(orders.id, resales.orderId))
      .innerJoin(events, eq(events.id, resales.eventId))
      .innerJoin(orderSeats, eq(orderSeats.id, resales.seatId))
      .where(
        and(
          sql`(${resales.changedAt} > ${new Date(Date.now() - WEEK)} or ${resales.refundedAt} > ${new Date(Date.now() - WEEK)})`,
          inArray(resales.status, ['listed', 'refused', 'closed', 'sold']),
          sql`${resales.toldAs} is distinct from (case when ${resales.refundedAt} is not null then 'refunded' else ${resales.status} end)`,
          // Remis « à faire » par erreur corrigée : le vendeur ne reçoit pas deux fois la nouvelle.
          sql`${resales.toldAs} is distinct from 'refunded'`,
        ),
      )
      .orderBy(asc(resales.changedAt));
    for (const { resale: r, order, event, seat } of list) {
      const rules = await resaleRules(this.db);
      const what = r.refundedAt ? 'refunded' : r.status;
      const place = placeLabel(seat).text;
      const message = {
        listed: {
          title: `En vente : ${event.title}`,
          lines: [
            `Votre billet « ${place} » est en revente.`,
            ...(rules.soldOutOnly
              ? [
                  'Il est proposé aux acheteurs dès que sa catégorie est complète.',
                ]
              : []),
            'Tant que personne ne l’achète, il reste à vous et ouvre l’entrée.',
          ],
          button: 'Suivre ma revente',
        },
        refused: {
          title: `Revente refusée : ${event.title}`,
          lines: [
            `Votre billet « ${place} » n’est pas en revente. Motif : ${r.reason}`,
            'Il reste à vous et ouvre l’entrée.',
          ],
          button: 'Voir mon billet',
        },
        closed: {
          title: `Fin de la revente : ${event.title}`,
          lines: [
            `Votre billet « ${place} » n’est plus en revente. ${r.reason}`,
            ...(r.reason === LATE
              ? [
                  'Il n’a pas trouvé d’acheteur : il reste à vous et ouvre l’entrée.',
                ]
              : []),
          ],
          button: 'Voir mon billet',
        },
        sold: {
          title: `Billet revendu : ${event.title}`,
          lines: [
            `Votre billet « ${place} » a trouvé un nouveau propriétaire. Il ne vous permet plus d’entrer.`,
            ...(r.backXof
              ? [
                  `Nous vous envoyons ${francs(r.backXof)} sur le numéro qui a payé.`,
                ]
              : []),
          ],
          button: 'Suivre mon argent',
        },
        refunded: {
          title: `${francs(r.backXof)} envoyés`,
          lines: [
            `L’argent de votre billet « ${place} » pour ${event.title} est parti.${r.refundReference ? ` Référence : ${r.refundReference}.` : ''}`,
          ],
          button: 'Voir le détail',
        },
      }[what as 'listed'];
      await this.tell(order, r, what, message);
    }
  }

  /** Téléphones et e-mail. Noté avant l'envoi, et remis comme avant si rien n'est parti. */
  private async tell(
    order: typeof orders.$inferSelect,
    r: Resale,
    toldAs: string,
    m: { title: string; lines: string[]; button: string },
  ) {
    const mine = eq(resales.id, r.id);
    await this.db.update(resales).set({ toldAs }).where(mine);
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
        this.log.error(`Revente ${r.id} : ${String(e)}`);
        again ||= !(e instanceof MailError && e.permanent);
      }
    if (again && !sent)
      await this.db.update(resales).set({ toldAs: r.toldAs }).where(mine);
  }

  private async askTeam(event: string, seat: string, r: Resale) {
    const team = await this.db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.role, 'super_admin'), eq(users.access, 'owner')));
    for (const { name, email } of team)
      await this.mailer
        .send(ResaleAskMail, {
          to: { name, address: email },
          data: {
            event,
            place: placeLabel(seat).text,
            priceXof: r.priceXof,
            totalXof: r.priceXof + r.markupXof,
          },
        })
        .catch((e) => this.log.error(`Demande non annoncée : ${String(e)}`));
  }
}
