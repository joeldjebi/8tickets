import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { type Column, toCsv, toXlsx } from '../common/sheet.js';
import { DB, type Database } from '../db/db.module.js';
import { placeLabel } from '../halls/plan.js';
import { discreet } from '../passes/masked.js';
import { defaultBp } from '../orders/commission.js';
import type { ReportQuery } from './reports.dto.js';

const PAGE = 40;
/** Garde-fou : au-delà, le fichier serait trop lourd à préparer d'un coup. */
const EXPORT_MAX = 50_000;
const DAY = 86_400_000;

/** Filtres d'une lecture. `org` est imposé par le serveur côté organisateur. */
export type Filters = ReportQuery & {
  /** Pour un organisateur : coordonnées des clients en partie cachées. Posé par le contrôleur, jamais lu dans l'adresse. */
  hide?: boolean;
};
/** Qui regarde : le super admin voit tout, un organisateur sa seule structure. */
export type Viewer = { org: string | null; boss: boolean };

type Row = Record<string, any>;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Les dates sortent toujours en UTC, quel que soit le réglage du serveur de base de données. */
const at = (column: SQL) =>
  sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;
const like = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;
/** Un client se reconnaît à son numéro, écrit de n'importe quelle façon, sinon à son e-mail. */
const buyer = sql`coalesce(nullif(right(regexp_replace(coalesce(o.phone, ''), '\\D', '', 'g'), 10), ''), nullif(o.email, ''))`;

/** Statistiques, tableaux filtrés et fichiers. Abidjan est à l'heure UTC toute l'année. */
@Injectable()
export class ReportsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  private async rows(query: SQL): Promise<Row[]> {
    return (await this.db.execute(query)).rows;
  }

  /** Chiffres et courbes des commandes payées. */
  async stats(f: Filters) {
    const range = period(f);
    const run = (query: SQL) => this.rows(query);
    const sales = scope(f, range);
    const only = scopeEvent(f);
    const totals = (r: Range | null) =>
      run(sql`
        select count(*)::int as orders,
               coalesce(sum(o.total_xof), 0)::float8 as "totalXof",
               coalesce(sum(o.total_xof - o.fee_xof - o.insurance_xof), 0)::float8 as "ticketsXof",
               coalesce(sum(o.fee_xof), 0)::float8 as "feesXof",
               coalesce(sum(o.commission_xof), 0)::float8 as "commissionXof",
               coalesce(sum(s.count), 0)::int as seats,
               count(distinct ${buyer})::int as buyers
          ${scope(f, r)}`).then((r) => r[0]);
    const [first] = await run(sql`
      select to_char(min(o.paid_at) at time zone 'UTC', 'YYYY-MM-DD') as day ${sales}`);
    const today = ymd(Date.now());
    const from = range?.from ?? first.day ?? today;
    const to = range?.to ?? today;
    const long = (Date.parse(to) - Date.parse(from)) / DAY > 92;
    const step = long ? sql`'1 month'` : sql`'1 day'`;
    const unit = long ? sql`'month'` : sql`'day'`;
    const top = (key: SQL, label: SQL) =>
      run(sql`
        select ${key} as id, ${label} as name, sum(s.count)::int as seats,
               sum(o.total_xof - o.fee_xof - o.insurance_xof)::float8 as "ticketsXof"
          ${sales} group by 1, 2 order by 4 desc, 3 desc limit 8`);
    const [
      now,
      before,
      series,
      methods,
      categories,
      events,
      orgs,
      hours,
      done,
    ] = await Promise.all([
      totals(range),
      range ? totals(previous(range)) : null,
      run(sql`
          select to_char(d, 'YYYY-MM-DD') as day,
                 coalesce(sum(x.xof), 0)::float8 as "ticketsXof",
                 coalesce(sum(x.total), 0)::float8 as "totalXof",
                 coalesce(sum(x.seats), 0)::int as seats,
                 count(x.xof)::int as orders
            from generate_series(date_trunc(${unit}, ${from}::timestamp),
                                 ${to}::timestamp, ${step}::interval) d
            left join (select date_trunc(${unit}, o.paid_at at time zone 'UTC') as day,
                              o.total_xof - o.fee_xof - o.insurance_xof as xof, o.total_xof as total,
                              s.count as seats ${sales}) x on x.day = d
           group by d order by d`),
      run(sql`
          select p.method, p.provider, count(*)::int as orders,
                 sum(o.total_xof)::float8 as "amountXof"
            ${sales} group by 1, 2 order by 4 desc, 3 desc`),
      run(sql`
          select t.category as name, count(*)::int as seats,
                 sum(t.price_xof)::float8 as "ticketsXof"
            from (select o.id ${sales}) x join order_seats t on t.order_id = x.id
           group by 1 order by 3 desc, 2 desc limit 8`),
      f.event ? [] : top(sql`e.id`, sql`e.title`),
      f.org || f.event ? [] : top(sql`g.id`, sql`g.name`),
      run(sql`
          select h as hour, count(x.hour)::int as orders
            from generate_series(0, 23) h
            left join (select extract(hour from o.paid_at at time zone 'UTC')::int as hour ${sales}) x
              on x.hour = h
           group by h order by h`),
      // Commandes commencées pendant la période : combien sont allées au bout ?
      run(sql`
          select count(*) filter (where o.status = 'paid')::int as paid,
                 count(*) filter (where o.status = 'pending' and o.expires_at > now())::int as waiting,
                 count(*) filter (where o.status in ('expired', 'cancelled') and o.paid_at is null
                    or (o.status = 'pending' and o.expires_at <= now()))::int as abandoned
            from orders o join events e on e.id = o.event_id
           where o.resale_id is null ${only} ${between(sql`o.created_at`, range)}`).then(
        (r) => r[0],
      ),
    ]);
    return {
      from,
      to,
      step: long ? 'month' : 'day',
      totals: net(now),
      previous: before && net(before),
      series,
      methods,
      categories,
      events,
      organizers: orgs,
      hours,
      orders: done,
    };
  }

  /** Commandes payées, filtrées ; `totals` porte sur tout le résultat, pas sur la page. */
  async sales(f: Filters) {
    const range = period(f);
    const page = f.page ?? 1;
    const [list, [totals]] = await Promise.all([
      this.saleRows(f, PAGE, (page - 1) * PAGE),
      this.rows(sql`
        select count(*)::int as orders, coalesce(sum(s.count), 0)::int as seats,
               coalesce(sum(o.total_xof), 0)::float8 as "totalXof",
               coalesce(sum(o.total_xof - o.fee_xof - o.insurance_xof), 0)::float8 as "ticketsXof",
               coalesce(sum(o.fee_xof), 0)::float8 as "feesXof",
               coalesce(sum(o.commission_xof), 0)::float8 as "commissionXof"
          ${scope(f, range)}`),
    ]);
    return { list, totals: net(totals), ...pages(page, totals.orders) };
  }

  private async saleRows(f: Filters, limit: number, offset = 0) {
    const order: Record<string, SQL> = {
      ancien: sql`o.paid_at, o.id`,
      montant: sql`o.total_xof desc, o.paid_at desc, o.id`,
      places: sql`s.count desc, o.paid_at desc, o.id`,
    };
    const list = await this.rows(sql`
      select o.id, e.id as "eventId", e.title as event, g.id as "orgId", g.name as organization,
             o.phone, o.email, o.total_xof as "totalXof",
             (o.total_xof - o.fee_xof - o.insurance_xof) as "ticketsXof", o.fee_xof as "feeXof",
             o.commission_xof as "commissionXof", o.commission_bp as "commissionBp",
             (o.total_xof - o.fee_xof - o.insurance_xof - o.commission_xof) as "netXof",
             ${at(sql`o.paid_at`)} as "paidAt", p.method, p.provider, p.reference, s.count,
             (select array_agg(seat order by seat) from order_seats where order_id = o.id) as seats,
             (select coalesce(json_agg(json_build_object('name', category, 'count', n) order by category), '[]'::json)
                from (select category, count(*)::int as n from order_seats
                       where order_id = o.id group by category) c) as categories,
             (select count(*)::int from checkins k join order_seats t on t.id = k.seat_id
               where t.order_id = o.id and k.accepted) as entered
        ${scope(f, period(f))}
       order by ${order[f.sort ?? ''] ?? sql`o.paid_at desc, o.id`}
       limit ${limit} offset ${offset}`);
    return f.hide ? list.map(discreet) : list;
  }

  /** Clients : toutes les commandes d'un même numéro (ou d'un même e-mail) réunies. */
  async buyers(f: Filters) {
    const page = f.page ?? 1;
    const [list, [totals]] = await Promise.all([
      this.buyerRows(f, PAGE, (page - 1) * PAGE),
      this.rows(sql`
        select count(*)::int as buyers, count(*) filter (where n > 1)::int as loyal,
               coalesce(sum(xof), 0)::float8 as "ticketsXof",
               coalesce(sum(n), 0)::int as orders, coalesce(sum(seats), 0)::int as seats
          from (select count(*) as n, sum(s.count) as seats, sum(o.total_xof - o.fee_xof - o.insurance_xof) as xof
                  ${scope(f, period(f))} and ${buyer} is not null group by ${buyer}) b`),
    ]);
    return { list, totals, ...pages(page, totals.buyers) };
  }

  private async buyerRows(f: Filters, limit: number, offset = 0) {
    const order: Record<string, SQL> = {
      recent: sql`max(o.paid_at) desc`,
      commandes: sql`count(*) desc, sum(o.total_xof) desc`,
    };
    const list = await this.rows(sql`
      select ${buyer} as id, (array_agg(o.id order by o.paid_at desc))[1] as "lastOrder",
             (array_agg(o.phone order by o.paid_at desc) filter (where o.phone is not null))[1] as phone,
             (array_agg(o.email order by o.paid_at desc) filter (where o.email is not null))[1] as email,
             count(*)::int as orders, sum(s.count)::int as seats,
             sum(o.total_xof)::float8 as "totalXof",
             sum(o.total_xof - o.fee_xof - o.insurance_xof)::float8 as "ticketsXof",
             array_agg(distinct e.title) as events,
             ${at(sql`min(o.paid_at)`)} as "firstAt", ${at(sql`max(o.paid_at)`)} as "lastAt"
        ${scope(f, period(f))} and ${buyer} is not null
       group by ${buyer}
       order by ${order[f.sort ?? ''] ?? sql`sum(o.total_xof) desc, max(o.paid_at) desc`}, 1
       limit ${limit} offset ${offset}`);
    // `id` est le numéro ou l'adresse en clair : il ne sort pas non plus.
    return f.hide
      ? list.map((b) => ({ ...discreet(b), id: b.lastOrder }))
      : list;
  }

  /** Billets en cours de validité et la personne qui les porte ; la période porte sur la date de l'événement. */
  async attendees(f: Filters) {
    const page = f.page ?? 1;
    const [list, [totals], [found]] = await Promise.all([
      this.attendeeRows(f, PAGE, (page - 1) * PAGE),
      // Les chiffres du haut ne dépendent pas du choix « entrés / pas venus ».
      this.rows(sql`
        select count(*)::int as tickets,
               count(*) filter (where state = 'entres')::int as entered,
               count(*) filter (where state = 'absents')::int as absent,
               count(*) filter (where app is not null)::int as app
          from (${attendees({ ...f, view: undefined })}) a`),
      this.rows(sql`select count(*)::int as n from (${attendees(f)}) a`),
    ]);
    return { list, totals, ...pages(page, found.n) };
  }

  private attendeeRows(f: Filters, limit: number, offset = 0) {
    const order: Record<string, SQL> = {
      ancien: sql`starts, "eventId", seat, id`,
      entree: sql`entered desc nulls last, starts desc, seat, id`,
    };
    return this.rows(sql`
      select id, "eventId", event, organization, name, phone, email, kind, category, seat, app, state,
             ${at(sql`starts`)} as "startsAt", ${at(sql`entered`)} as "enteredAt"
        from (${attendees(f)}) a
       order by ${order[f.sort ?? ''] ?? sql`starts desc, "eventId", seat, id`}
       limit ${limit} offset ${offset}`);
  }

  /** Premières ouvertures de l'app dans le temps. */
  async installs(f: Filters) {
    const range = period(f);
    const [all] = await this.rows(sql`
      select coalesce(sum(count), 0)::int as total,
             to_char(min(day), 'YYYY-MM-DD') as first from app_installs`);
    const today = ymd(Date.now());
    const from = range?.from ?? all.first ?? today;
    const to = range?.to ?? today;
    const long = (Date.parse(to) - Date.parse(from)) / DAY > 92;
    const sum = (r: Range) =>
      this.rows(
        sql`
        select coalesce(sum(count) filter (where platform = 'ios'), 0)::int as ios,
               coalesce(sum(count) filter (where platform = 'android'), 0)::int as android,
               coalesce(sum(count), 0)::int as total
          from app_installs where day between ${r.from}::date and ${r.to}::date`,
      ).then((x) => x[0]);
    const [totals, before, series] = await Promise.all([
      sum({ from, to }),
      range ? sum(previous(range)) : null,
      this.rows(sql`
        select to_char(d, 'YYYY-MM-DD') as day,
               coalesce(sum(i.count) filter (where i.platform = 'ios'), 0)::int as ios,
               coalesce(sum(i.count) filter (where i.platform = 'android'), 0)::int as android
          from generate_series(date_trunc(${long ? sql`'month'` : sql`'day'`}, ${from}::timestamp),
                               ${to}::timestamp, ${long ? sql`'1 month'` : sql`'1 day'`}::interval) d
          left join app_installs i on date_trunc(${long ? sql`'month'` : sql`'day'`}, i.day::timestamp) = d
               and i.day between ${from}::date and ${to}::date
         group by d order by d`),
    ]);
    return {
      from,
      to,
      step: long ? 'month' : 'day',
      all: all.total,
      totals,
      previous: before,
      series,
    };
  }

  /** Événements d'une liste, avec leurs ventes ; `counts` : combien dans chaque état. */
  async events(f: Filters, viewer: Viewer) {
    const all = await this.eventRows(f, viewer);
    const counts: Record<string, number> = { all: all.length };
    for (const view of Object.keys(VIEWS))
      counts[view] = all.filter(VIEWS[view]).length;
    const kept = all.filter(VIEWS[f.view ?? ''] ?? (() => true));
    const sum = (key: string) => kept.reduce((n, e) => n + Number(e[key]), 0);
    return {
      list: kept,
      counts,
      totals: {
        events: kept.length,
        sold: sum('sold'),
        room: sum('room'),
        revenueXof: sum('revenueXof'),
        commissionXof: sum('commissionXof'),
        netXof: sum('netXof'),
      },
    };
  }

  private async eventRows(f: Filters, viewer: Viewer) {
    const general = await defaultBp(this.db);
    const order: Record<string, SQL> = {
      ventes: sql`"revenueXof" desc, e.starts_at`,
      places: sql`sold desc, e.starts_at`,
      nom: sql`lower(e.title)`,
      recent: sql`e.created_at desc`,
    };
    // Le brouillon d'un autre reste chez lui, comme partout ailleurs.
    const seen = viewer.boss
      ? sql`and (e.status <> 'draft' or e.organization_id = ${viewer.org})`
      : viewer.org
        ? sql`and e.organization_id = ${viewer.org}`
        : sql`and e.status <> 'draft'`;
    return this.rows(sql`
      select e.id, e.slug, e.title, e.category, e.status, g.id as "orgId", g.name as organization,
             coalesce(v.name, e.place_name) as "venueName",
             coalesce(v.commune, e.place_commune) as commune,
             ${at(sql`e.starts_at`)} as "startsAt", ${at(sql`e.created_at`)} as "createdAt",
             (e.starts_at <= now()) as past,
             (e.sales_open or coalesce(e.sales_open_at <= now(), false)) as "salesOpen",
             e.cover_file as "coverFile", e.cover_width as "coverWidth", e.cover_height as "coverHeight",
             (e.organization_id = ${viewer.org}) is true as mine,
             coalesce(e.commission_bp, g.commission_bp, ${general})::int as "commissionBp",
             (select coalesce(sum(capacity), 0)::int from ticket_types where event_id = e.id) as room,
             x.sold, x.orders, x."revenueXof", x."commissionXof",
             (x."revenueXof" - x."commissionXof") as "netXof"
        from events e
        join organizations g on g.id = e.organization_id
        left join venues v on v.id = e.venue_id
        cross join lateral (
          select count(*)::int as orders,
                 coalesce(sum(o.total_xof - o.fee_xof - o.insurance_xof), 0)::float8 as "revenueXof",
                 coalesce(sum(o.commission_xof), 0)::float8 as "commissionXof",
                 coalesce(sum((select count(*) from order_seats where order_id = o.id)), 0)::int as sold
            from orders o where o.event_id = e.id and o.status = 'paid') x
       where true ${seen}
         ${f.org ? sql`and e.organization_id = ${f.org}` : sql``}
         ${f.category ? sql`and e.category = ${f.category}` : sql``}
         ${
           f.q
             ? sql`and (e.title ilike ${like(f.q)} or g.name ilike ${like(f.q)}
                 or coalesce(v.name, e.place_name) ilike ${like(f.q)}
                 or coalesce(v.commune, e.place_commune) ilike ${like(f.q)})`
             : sql``
         }
         ${between(sql`e.starts_at`, period(f))}
       order by ${order[f.sort ?? ''] ?? sql`(e.starts_at <= now()), abs(extract(epoch from e.starts_at - now()))`}, e.id`);
  }

  /** Structures, avec leurs ventes. */
  async organizers(f: Filters) {
    const all = await this.organizerRows(f);
    const sum = (key: string) => all.reduce((n, g) => n + Number(g[key]), 0);
    return {
      list: all,
      totals: {
        organizers: all.length,
        active: all.filter((g) => g.online > 0).length,
        seats: sum('seats'),
        revenueXof: sum('revenueXof'),
        commissionXof: sum('commissionXof'),
        netXof: sum('netXof'),
      },
    };
  }

  private async organizerRows(f: Filters, id?: string) {
    const general = await defaultBp(this.db);
    const order: Record<string, SQL> = {
      nom: sql`lower(g.name)`,
      recent: sql`g.created_at desc`,
      places: sql`s.seats desc`,
    };
    const online = sql`(select count(*)::int from events e where e.organization_id = g.id
      and e.status = 'published' and e.starts_at > now())`;
    const view: Record<string, SQL> = {
      actifs: sql`and ${online} > 0`,
      ventes: sql`and s.orders > 0`,
      calmes: sql`and s.orders = 0`,
    };
    return this.rows(sql`
      select g.id, g.name, ${at(sql`g.created_at`)} as "createdAt",
             u.name as contact, u.email, coalesce(u.role = 'super_admin', false) as house,
             (select count(*)::int from events e
               where e.organization_id = g.id and e.status <> 'draft') as events,
             g.commission_bp as "ownBp", coalesce(g.commission_bp, ${general})::int as "commissionBp",
             ${online} as online, s.*, (s."revenueXof" - s."commissionXof") as "netXof"
        from organizations g
        left join lateral (
          select name, email, role from users
           where organization_id = g.id order by access <> 'owner', created_at limit 1) u on true
        cross join lateral (
          select count(*)::int as orders,
                 coalesce(sum(o.total_xof - o.fee_xof - o.insurance_xof), 0)::float8 as "revenueXof",
                 coalesce(sum(o.commission_xof), 0)::float8 as "commissionXof",
                 coalesce(sum((select count(*) from order_seats where order_id = o.id)), 0)::int as seats
            from orders o join events e on e.id = o.event_id
           where e.organization_id = g.id and o.status = 'paid') s
       where true ${id ? sql`and g.id = ${id}` : sql``}
         ${view[f.view ?? ''] ?? sql``}
         ${
           f.q
             ? sql`and (g.name ilike ${like(f.q)} or exists (select 1 from users w
                 where w.organization_id = g.id and (w.name ilike ${like(f.q)} or w.email ilike ${like(f.q)})))`
             : sql``
         }
         ${between(sql`g.created_at`, period(f))}
       order by ${order[f.sort ?? ''] ?? sql`house desc, s."revenueXof" desc, g.created_at desc`}, g.id`);
  }

  /** Fiche d'une structure : qui, combien, ce qui reste à traiter. */
  async organizer(id: string) {
    const [org] = await this.organizerRows({}, id);
    if (!org) throw new NotFoundException('Organisateur introuvable.');
    const [users, halls, exceptions, [more]] = await Promise.all([
      this.rows(sql`
        select id, name, email, role, access, ${at(sql`created_at`)} as "createdAt"
          from users where organization_id = ${id} order by created_at`),
      this.rows(sql`
        select id, name, commune, ${at(sql`created_at`)} as "createdAt", done_at is not null as done
          from hall_requests where organization_id = ${id} order by created_at desc`),
      // Ces événements gardent leur propre taux, quel que soit celui de l'organisateur.
      this.rows(sql`
        select id, title, commission_bp as "commissionBp" from events
         where organization_id = ${id} and commission_bp is not null and status not in ('draft', 'cancelled')
         order by starts_at desc`),
      this.rows(sql`
        select
          (select count(*)::int from events where organization_id = ${id} and status = 'draft') as drafts,
          (select count(*)::int from events where organization_id = ${id} and status = 'submitted') as submitted,
          (select count(*)::int from events where organization_id = ${id} and status = 'rejected') as rejected,
          (select count(*)::int from events where organization_id = ${id} and status = 'cancelled') as cancelled,
          (select count(*)::int from events where organization_id = ${id} and status = 'published' and starts_at <= now()) as past,
          (select count(*)::int from checkins c join order_seats s on s.id = c.seat_id
             join orders o on o.id = s.order_id
             join events e on e.id = s.event_id where e.organization_id = ${id} and c.accepted and o.status = 'paid') as entered,
          (select ${at(sql`min(o.paid_at)`)} from orders o join events e on e.id = o.event_id
            where e.organization_id = ${id} and o.status = 'paid') as "firstSaleAt",
          (select ${at(sql`max(o.paid_at)`)} from orders o join events e on e.id = o.event_id
            where e.organization_id = ${id} and o.status = 'paid') as "lastSaleAt",
          (select count(*)::int from payments p join orders o on o.id = p.order_id join events e on e.id = o.event_id
            where e.organization_id = ${id} and p.status = 'refund_due') as "refundCount",
          (select coalesce(sum(coalesce(p.refund_xof, p.amount_xof)), 0)::float8 from payments p join orders o on o.id = p.order_id
             join events e on e.id = o.event_id
            where e.organization_id = ${id} and p.status = 'refund_due') as "refundXof"`),
    ]);
    return { ...org, ...more, users, halls, exceptions };
  }

  /** Choix proposés dans les filtres. */
  async options(viewer: Viewer) {
    const mine = viewer.boss
      ? sql`(e.status <> 'draft' or e.organization_id = ${viewer.org})`
      : sql`e.organization_id = ${viewer.org}`;
    const [events, organizers] = await Promise.all([
      this.rows(sql`
        select e.id, e.title as name, e.organization_id as "orgId", e.category
          from events e where ${mine} order by lower(e.title), e.starts_at`),
      viewer.boss
        ? this.rows(
            sql`select id, name from organizations order by lower(name)`,
          )
        : [],
    ]);
    return { events, organizers };
  }

  /** Le tableau affiché, avec les mêmes filtres, en entier. */
  async file(
    kind: string,
    f: Filters,
    viewer: Viewer,
    format: 'xlsx' | 'csv' = 'xlsx',
  ) {
    const table = await this.table(kind, f, viewer);
    if (!table) throw new NotFoundException('Fichier introuvable.');
    if (table.rows.length > EXPORT_MAX)
      throw new BadRequestException(
        'Trop de lignes pour un seul fichier. Choisissez une période plus courte.',
      );
    return {
      name: `8tickets-${kind}-${ymd(Date.now())}.${format}`,
      data:
        format === 'csv'
          ? toCsv(table.columns, table.rows)
          : toXlsx(table.title, table.columns, table.rows),
    };
  }

  private async table(
    kind: string,
    f: Filters,
    viewer: Viewer,
  ): Promise<{ title: string; columns: Column<Row>[]; rows: Row[] } | null> {
    const { boss } = viewer;
    const when = (title: string, key: string): Column<Row> => ({
      title,
      kind: 'date',
      width: 18,
      value: (r) => r[key],
    });
    const text = (title: string, key: string, width = 24): Column<Row> => ({
      title,
      width,
      value: (r) => r[key],
    });
    const n = (title: string, key: string): Column<Row> => ({
      title,
      kind: 'nombre',
      width: 12,
      value: (r) => r[key],
    });
    const xof = (title: string, key: string): Column<Row> => ({
      title,
      kind: 'xof',
      value: (r) => r[key],
    });
    const rate: Column<Row> = {
      title: 'Taux de commission (%)',
      kind: 'pourcent',
      value: (r) => r.commissionBp / 100,
    };
    if (kind === 'ventes')
      return {
        title: 'Ventes',
        rows: await this.saleRows(f, EXPORT_MAX + 1),
        columns: [
          when('Date', 'paidAt'),
          text('Événement', 'event', 34),
          ...(boss ? [text('Organisateur', 'organization')] : []),
          text('Téléphone', 'phone', 18),
          text('E-mail', 'email', 30),
          n('Billets', 'count'),
          {
            title: 'Catégories',
            width: 26,
            value: (r) =>
              r.categories.map((c: Row) => `${c.name} x${c.count}`).join(', '),
          },
          {
            title: 'Places',
            width: 26,
            value: (r) =>
              r.seats?.[0]?.startsWith('Libre ')
                ? 'Placement libre'
                : r.seats?.join(', '),
          },
          {
            title: 'Moyen de paiement',
            width: 20,
            value: (r) =>
              r.method ? (METHODS[r.method] ?? r.method) : 'Aucun',
          },
          ...(boss ? [text('Prestataire', 'provider', 14)] : []),
          text('Référence', 'reference', 26),
          xof('Prix des billets', 'ticketsXof'),
          ...(boss
            ? [
                xof('Frais de service', 'feeXof'),
                xof('Payé par le client', 'totalXof'),
              ]
            : []),
          rate,
          xof('Commission 8Tickets', 'commissionXof'),
          xof('Part de l’organisateur', 'netXof'),
          n('Billets entrés', 'entered'),
        ],
      };
    if (kind === 'acheteurs')
      return {
        title: 'Acheteurs',
        rows: await this.buyerRows(f, EXPORT_MAX + 1),
        columns: [
          text('Téléphone', 'phone', 18),
          text('E-mail', 'email', 30),
          n('Commandes', 'orders'),
          n('Billets', 'seats'),
          boss
            ? xof('Total payé', 'totalXof')
            : xof('Prix des billets', 'ticketsXof'),
          when('Premier achat', 'firstAt'),
          when('Dernier achat', 'lastAt'),
          { title: 'Événements', width: 50, value: (r) => r.events.join(', ') },
        ],
      };
    if (kind === 'spectateurs' && boss)
      return {
        title: 'Spectateurs',
        rows: await this.attendeeRows(f, EXPORT_MAX + 1),
        columns: [
          text('Événement', 'event', 34),
          text('Organisateur', 'organization'),
          when('Date', 'startsAt'),
          text('Nom', 'name'),
          text('Téléphone', 'phone', 18),
          text('E-mail', 'email', 30),
          { title: 'Billet', width: 20, value: (r) => KINDS[r.kind] },
          text('Catégorie', 'category', 20),
          {
            title: 'Place',
            width: 26,
            value: (r) => placeLabel(r.seat).text,
          },
          { title: 'Présence', width: 14, value: (r) => STATES[r.state] },
          when('Entré le', 'enteredAt'),
          {
            title: 'App 8Tickets',
            width: 14,
            value: (r) =>
              r.app === 'ios' ? 'iPhone' : r.app ? 'Android' : null,
          },
        ],
      };
    if (kind === 'evenements')
      return {
        title: 'Événements',
        rows: (await this.events(f, viewer)).list,
        columns: [
          text('Événement', 'title', 34),
          ...(boss ? [text('Organisateur', 'organization')] : []),
          when('Date', 'startsAt'),
          text('Salle', 'venueName', 28),
          text('Commune', 'commune', 16),
          text('Type', 'category', 16),
          { title: 'État', value: stateOf },
          n('Places vendues', 'sold'),
          n('Places au total', 'room'),
          n('Commandes', 'orders'),
          xof('Ventes', 'revenueXof'),
          rate,
          xof('Commission 8Tickets', 'commissionXof'),
          xof('Part de l’organisateur', 'netXof'),
        ],
      };
    if (kind === 'organisateurs' && boss)
      return {
        title: 'Organisateurs',
        rows: await this.organizerRows(f),
        columns: [
          text('Structure', 'name', 30),
          text('Contact', 'contact'),
          text('E-mail', 'email', 30),
          when('Inscription', 'createdAt'),
          n('Événements', 'events'),
          n('En ligne', 'online'),
          n('Commandes', 'orders'),
          n('Billets vendus', 'seats'),
          xof('Ventes', 'revenueXof'),
          rate,
          xof('Commission 8Tickets', 'commissionXof'),
          xof('Part de l’organisateur', 'netXof'),
        ],
      };
    return null;
  }
}

const KINDS: Record<string, string> = {
  achat: 'Acheté',
  recu: 'Reçu d’un proche',
  invite: 'Invitation',
  papier: 'Billet papier',
};
const STATES: Record<string, string> = {
  entres: 'Entré',
  absents: 'Pas venu',
  attendus: 'Attendu',
};
const METHODS: Record<string, string> = {
  orange: 'Orange Money',
  mtn: 'MTN MoMo',
  moov: 'Moov Money',
  wave: 'Wave',
  card: 'Carte bancaire',
};

const VIEWS: Record<string, (e: Row) => boolean> = {
  submitted: (e) => e.status === 'submitted',
  published: (e) => e.status === 'published' && !e.past,
  mine: (e) => e.mine,
  draft: (e) => e.status === 'draft',
  rejected: (e) => e.status === 'rejected',
  past: (e) => e.status === 'published' && e.past,
  cancelled: (e) => e.status === 'cancelled',
};
const stateOf = (e: Row) =>
  e.status === 'published'
    ? e.past
      ? 'Terminé'
      : e.salesOpen
        ? 'En ligne'
        : 'Vente fermée'
    : {
        draft: 'Brouillon',
        submitted: 'En attente',
        rejected: 'À corriger',
        cancelled: 'Annulé',
      }[e.status as string];

const net = (t: Row) => ({ ...t, netXof: t.ticketsXof - t.commissionXof });
const pages = (page: number, total: number) => ({
  page,
  total,
  pages: Math.max(1, Math.ceil(total / PAGE)),
});

type Range = { from: string; to: string };
/** Premier et dernier jour demandés, tous deux compris ; `null` : depuis le début. */
function period(f: Filters): Range | null {
  if (f.from || f.to) {
    const from = f.from ?? '2020-01-01';
    const to = f.to ?? ymd(Date.now());
    // Le 31 février n'existe pas : Postgres le refuserait avec une erreur interne.
    for (const d of [from, to])
      if (Number.isNaN(Date.parse(d)) || ymd(Date.parse(d)) !== d)
        throw new BadRequestException('Entrez une date valable.');
    if (from > to)
      throw new BadRequestException(
        'La date de fin doit suivre la date de début.',
      );
    return { from, to };
  }
  if (!f.days) return null;
  return { from: ymd(Date.now() - (f.days - 1) * DAY), to: ymd(Date.now()) };
}
/** La période juste avant, de même durée : pour dire si les ventes montent. */
function previous({ from, to }: Range): Range {
  const length = Date.parse(to) - Date.parse(from) + DAY;
  return {
    from: ymd(Date.parse(from) - length),
    to: ymd(Date.parse(from) - DAY),
  };
}
const between = (column: SQL, r: Range | null) =>
  r
    ? sql`and ${column} >= ${`${r.from}T00:00:00Z`}::timestamptz
          and ${column} < ${`${r.to}T00:00:00Z`}::timestamptz + interval '1 day'`
    : sql``;
const scopeEvent = (f: Filters) =>
  sql`${f.org ? sql`and e.organization_id = ${f.org}` : sql``}
      ${f.event ? sql`and e.id = ${f.event}` : sql``}
      ${f.category ? sql`and e.category = ${f.category}` : sql``}`;

/** Commandes payées qui répondent aux filtres : `o`, `e`, `g`, le paiement `p` et les places `s`. */
function scope(f: Filters, range: Range | null) {
  // Avec ou sans indicatif, c'est le même numéro.
  const digits = (f.q ?? '').replace(/\D/g, '').slice(-10);
  // Coordonnées cachées : seule une recherche complète trouve, sinon on les devinerait lettre par lettre.
  const contact = f.hide
    ? sql`lower(o.email) = lower(${f.q ?? ''})
             or ${digits.length === 10 ? sql`right(regexp_replace(o.phone, '\\D', '', 'g'), 10) = ${digits}` : sql`false`}`
    : sql`o.email ilike ${like(f.q ?? '')}
             or ${digits.length >= 4 ? sql`regexp_replace(o.phone, '\\D', '', 'g') like ${like(digits)}` : sql`false`}`;
  return sql`
    from orders o
    join events e on e.id = o.event_id
    join organizations g on g.id = e.organization_id
    left join lateral (
      select method, provider, provider_reference as reference from payments
       where order_id = o.id and status = 'succeeded'
       order by confirmed_at limit 1) p on true
    cross join lateral (
      select count(*)::int as count from order_seats where order_id = o.id) s
   where o.status = 'paid' ${scopeEvent(f)} ${between(sql`o.paid_at`, range)}
     ${
       f.buyer
         ? sql`and ${buyer} = (select ${buyer} from orders o join events e on e.id = o.event_id
                 where o.id = ${f.buyer} ${f.org ? sql`and e.organization_id = ${f.org}` : sql``})`
         : sql``
     }
     ${
       f.method === 'free'
         ? sql`and p.method is null`
         : f.method
           ? sql`and p.method = ${f.method}`
           : sql``
     }
     ${
       f.q
         ? sql`and (e.title ilike ${like(f.q)} or ${contact}
             or exists (select 1 from payments q where q.order_id = o.id
                   and (q.ref ilike ${like(f.q)} or q.provider_reference ilike ${like(f.q)})))`
         : sql``
     }`;
}

/**
 * Un billet, une ligne. Le billet appartient à qui l'a reçu en dernier, sinon à l'invité, sinon à l'acheteur.
 * Un billet papier compte une fois vendu, ou une fois scanné.
 */
function attendees(f: Filters) {
  const digits = (f.q ?? '').replace(/\D/g, '').slice(-10);
  return sql`
    select * from (
      select s.id, e.id as "eventId", e.title as event, g.name as organization, e.starts_at as starts,
             i.name, case when h.id is null then o.phone end as phone, coalesce(h.email, o.email) as email,
             case when t.seat_id is not null then 'papier' when h.resale_id is not null then 'revente' when h.id is not null then 'recu'
                  when i.id is not null then 'invite' else 'achat' end as kind,
             s.category, s.seat, k.scanned_at as entered,
             case when k.id is not null then 'entres'
                  when e.starts_at < now() - interval '12 hours' then 'absents' else 'attendus' end as state,
             (select platform from push_devices d
               where d.order_id = o.id and d.pass_id is not distinct from h.id
               order by d.created_at desc limit 1) as app
        from order_seats s
        join orders o on o.id = s.order_id
        join events e on e.id = o.event_id
        join organizations g on g.id = e.organization_id
        left join lateral (
          select id, email, resale_id from passes
           where seat_id = s.id and cancelled_at is null
           order by created_at desc limit 1) h on true
        left join guest_passes i on i.order_id = o.id
        left join paper_tickets t on t.seat_id = s.id
        left join checkins k on k.seat_id = s.id and k.accepted
       where s.active and s.claimed_at is null and e.status = 'published'
         and (o.status = 'paid' or (o.status = 'paper' and (t.sold_at is not null or k.id is not null)))
         ${scopeEvent(f)} ${between(sql`e.starts_at`, period(f))}) a
     where true
       ${f.view ? sql`and state = ${f.view}` : sql``}
       ${
         f.q
           ? sql`and (event ilike ${like(f.q)} or name ilike ${like(f.q)} or email ilike ${like(f.q)}
               or ${digits.length >= 4 ? sql`regexp_replace(phone, '\\D', '', 'g') like ${like(digits)}` : sql`false`})`
           : sql``
       }`;
}
