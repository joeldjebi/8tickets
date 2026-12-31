import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import { organizations } from '../db/schema.js';
import { defaultPromos, setDefaultPromos } from '../sell/promos.js';
import { defaultFree, setDefaultFree } from '../sell/quota.js';
import {
  defaultBp,
  setDefaultBp,
  toBp,
  toPercent,
} from '../orders/commission.js';

/** Commission et suivi d'un événement. */
@Injectable()
export class DashboardService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Taux de commission par défaut, en pourcentage. */
  async commission() {
    return { percent: toPercent(await defaultBp(this.db)) };
  }

  /** Ne change que les prochaines commandes : celles déjà passées gardent leur taux. */
  async setCommission(percent: number | null) {
    if (percent === null)
      throw new BadRequestException('Entrez le taux par défaut.');
    await setDefaultBp(this.db, toBp(percent));
    return this.commission();
  }

  /** Taux d'un organisateur, pour tous ses événements sans taux propre ; `null` : le taux par défaut. */
  async setOrganizerCommission(id: string, percent: number | null) {
    const [done] = await this.db
      .update(organizations)
      .set({ commissionBp: percent === null ? null : toBp(percent) })
      .where(eq(organizations.id, id))
      .returning({ bp: organizations.commissionBp });
    if (!done) throw new NotFoundException('Organisateur introuvable.');
    return { percent: done.bp === null ? null : toPercent(done.bp) };
  }

  /** Billets sans commission permis par événement, quand il n'a pas son propre plafond. */
  async freeTickets() {
    return { max: await defaultFree(this.db) };
  }

  async setFreeTickets(max: number | null) {
    if (max === null)
      throw new BadRequestException('Entrez le plafond général.');
    await setDefaultFree(this.db, max);
    return this.freeTickets();
  }

  /** Les organisateurs peuvent-ils faire des réductions, quand l'événement ne dit rien ? */
  async promos() {
    return { allowed: await defaultPromos(this.db) };
  }

  async setPromos(allowed: boolean | null) {
    if (allowed === null)
      throw new BadRequestException('Choisissez le réglage général.');
    await setDefaultPromos(this.db, allowed);
    return this.promos();
  }

  /** Tout ce qui concerne un événement : argent, commission, moyens de paiement, entrées. */
  async eventSummary(id: string) {
    const [event] = (
      await this.db.execute(sql`
      select e.id, e.title, e.status, to_char(e.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "startsAt",
             (e.sales_open or coalesce(e.sales_open_at <= now(), false)) as "salesOpen",
             e.commission_bp as "commissionBp",
             coalesce(g.commission_bp, (select value from settings where key = 'commission_bp'), 0)::int as "defaultBp"
        from events e join organizations g on g.id = e.organization_id where e.id = ${id}`)
    ).rows;
    if (!event) throw new NotFoundException('Événement introuvable.');
    const [[totals], methods, [rest]] = await Promise.all([
      this.db
        .execute(
          sql`
        select count(*)::int as orders,
               coalesce(sum(total_xof - fee_xof - insurance_xof), 0)::float8 as "grossXof",
               coalesce(sum(commission_xof), 0)::float8 as "commissionXof",
               coalesce(sum(fee_xof), 0)::float8 as "feesXof",
               (select count(*)::int from order_seats s join orders p on p.id = s.order_id
                 where p.event_id = ${id} and p.status = 'paid' and s.active) as seats
          from orders where event_id = ${id} and status = 'paid'`,
        )
        .then((r) => r.rows),
      this.db
        .execute(
          sql`
        select p.method, p.provider, count(distinct o.id)::int as orders,
               coalesce(sum(p.amount_xof), 0)::float8 as "amountXof"
          from payments p join orders o on o.id = p.order_id
         where o.event_id = ${id} and o.status = 'paid' and p.status = 'succeeded'
         group by p.method, p.provider order by 4 desc`,
        )
        .then((r) => r.rows),
      this.db
        .execute(
          sql`
        select
          (select count(*)::int from orders where event_id = ${id} and status = 'paid'
              and not exists (select 1 from payments where order_id = orders.id and status = 'succeeded')) as "free",
          (select count(*)::int from orders where event_id = ${id} and status = 'pending' and expires_at > now() and resale_id is null) as waiting,
          (select count(*)::int from orders where event_id = ${id} and resale_id is null
              and not exists (select 1 from guest_passes g where g.order_id = orders.id)
              and ((status in ('expired', 'cancelled') and paid_at is null) or (status = 'pending' and expires_at <= now()))) as abandoned,
          (select count(*)::int from payments p join orders o on o.id = p.order_id
              where o.event_id = ${id} and p.status = 'refund_due')
            + (select count(*)::int from resales where claim_id is null and event_id = ${id} and status = 'sold' and refunded_at is null and back_xof > 0)
            + (select count(*)::int from claims c join policies y on y.id = c.policy_id join orders o on o.id = y.order_id where o.event_id = ${id} and c.status = 'accepted' and c.refunded_at is null) as "refundCount",
          (select coalesce(sum(coalesce(p.refund_xof, p.amount_xof)), 0)::float8 from payments p join orders o on o.id = p.order_id
              where o.event_id = ${id} and p.status = 'refund_due')
            + (select coalesce(sum(back_xof), 0)::float8 from resales where claim_id is null and event_id = ${id} and status = 'sold' and refunded_at is null)
            + (select coalesce(sum(y.price_xof), 0)::float8 from claims c join policies y on y.id = c.policy_id join orders o on o.id = y.order_id where o.event_id = ${id} and c.status = 'accepted' and c.refunded_at is null) as "refundXof",
          (select count(*)::int from payments p join orders o on o.id = p.order_id
              where o.event_id = ${id} and p.status = 'refunded')
            + (select count(*)::int from resales where claim_id is null and event_id = ${id} and refunded_at is not null)
            + (select count(*)::int from claims c join policies y on y.id = c.policy_id join orders o on o.id = y.order_id where o.event_id = ${id} and c.status = 'accepted' and c.refunded_at is not null) as "refundedCount",
          (select coalesce(sum(coalesce(p.refund_xof, p.amount_xof)), 0)::float8 from payments p join orders o on o.id = p.order_id
              where o.event_id = ${id} and p.status = 'refunded')
            + (select coalesce(sum(back_xof), 0)::float8 from resales where claim_id is null and event_id = ${id} and refunded_at is not null)
            + (select coalesce(sum(y.price_xof), 0)::float8 from claims c join policies y on y.id = c.policy_id join orders o on o.id = y.order_id where o.event_id = ${id} and c.status = 'accepted' and c.refunded_at is not null) as "refundedXof",
          (select count(*)::int from orders where event_id = ${id} and status = 'cancelled' and paid_at is not null) as "toTell",
          (select count(*)::int from orders where event_id = ${id} and status = 'cancelled' and paid_at is not null
              and (cancel_told_at is null or email is null)
              and not exists (select 1 from push_devices where order_id = orders.id and pass_id is null and cancel_told_at is not null)) as "notTold",
          (select count(*)::int from checkins c join order_seats s on s.id = c.seat_id
              join orders o on o.id = s.order_id
              where s.event_id = ${id} and c.accepted and o.status = 'paid') as entered`,
        )
        .then((r) => r.rows),
    ]);
    const gross = Number(totals.grossXof);
    const commission = Number(totals.commissionXof);
    return {
      event: {
        ...event,
        rateBp: event.commissionBp ?? event.defaultBp,
      },
      orders: totals.orders,
      seats: totals.seats,
      grossXof: gross,
      commissionXof: commission,
      netXof: gross - commission,
      feesXof: totals.feesXof,
      methods,
      freeOrders: rest.free,
      waiting: rest.waiting,
      abandoned: rest.abandoned,
      refundCount: rest.refundCount,
      refundXof: rest.refundXof,
      refundedCount: rest.refundedCount,
      refundedXof: rest.refundedXof,
      /** Événement annulé : commandes concernées, et celles que ni e-mail ni notification n'a touchées. */
      toTell: rest.toTell,
      notTold: rest.notTold,
      entered: rest.entered,
    };
  }
}
