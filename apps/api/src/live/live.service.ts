import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DB, type Database } from '../db/db.module.js';
import { placeLabel } from '../halls/plan.js';

type Row = Record<string, any>;
/** Plusieurs écrans ouverts sur le même événement partagent une seule lecture. */
const FRESH_MS = 2000;
const LAST = 40;
const at = (column: SQL) =>
  sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** Le jour J : entrées et refus, porte par porte. Aucun montant n'y passe. */
@Injectable()
export class LiveService {
  private readonly shared = new Map<
    string,
    { at: number; data: Promise<Row> }
  >();

  constructor(@Inject(DB) private readonly db: Database) {}

  /** `organizationId` : limite à la structure de l'utilisateur ; `null` pour le super admin. */
  async event(id: string, organizationId: string | null) {
    const [mine] = await this.rows(sql`
      select 1 from events where id = ${id} and status = 'published'
        ${organizationId ? sql`and organization_id = ${organizationId}` : sql``}`);
    if (!mine) throw new NotFoundException('Cet événement n’est pas en ligne.');
    const now = Date.now();
    for (const [key, v] of this.shared)
      if (now - v.at > FRESH_MS) this.shared.delete(key);
    const known = this.shared.get(id);
    if (known) return known.data;
    const data = this.read(id);
    this.shared.set(id, { at: now, data });
    data.catch(() => this.shared.delete(id));
    return data;
  }

  private async rows(query: SQL): Promise<Row[]> {
    return (await this.db.execute(query)).rows;
  }

  private async read(id: string) {
    const [[event], categories, gates, reasons, rhythm, last] =
      await Promise.all([
        this.rows(sql`
          select e.title, coalesce(v.name, e.place_name) as "venueName",
                 ${at(sql`e.doors_at`)} as "doorsAt", ${at(sql`e.starts_at`)} as "startsAt"
            from events e left join venues v on v.id = e.venue_id where e.id = ${id}`),
        this.rows(sql`
          select s.category as name, count(*)::int as total,
                 count(c.id)::int as entered
            from order_seats s join orders o on o.id = s.order_id
            left join checkins c on c.seat_id = s.id and c.accepted
           where s.event_id = ${id} and s.active and o.status = 'paid'
           group by 1 order by max(s.price_xof) desc, 1`),
        // Un accès coupé reste tant qu'il a servi : ses entrées comptent.
        this.rows(sql`
          select g.id, g.name, g.revoked_at is not null as closed,
                 ${at(sql`g.last_seen_at`)} as "lastSeenAt",
                 (select count(*)::int from checkins c where c.gate_id = g.id and c.accepted) as entered,
                 (select count(*)::int from checkins c where c.gate_id = g.id and c.accepted
                     and c.scanned_at > now() - interval '10 minutes') as recent,
                 (select count(*)::int from checkins c where c.gate_id = g.id
                     and not c.accepted and c.cancelled_at is null)
                 + (select count(*)::int from refusals r where r.gate_id = g.id) as refused
            from gates g where g.event_id = ${id}
           order by g.created_at`),
        this.rows(sql`
          select reason, count(*)::int as count from (
            select r.reason from refusals r join gates g on g.id = r.gate_id where g.event_id = ${id}
            union all
            select 'used' from checkins c join gates g on g.id = c.gate_id
             where g.event_id = ${id} and not c.accepted and c.cancelled_at is null) x
           group by 1 order by 2 desc, 1`),
        // Entrées par tranche de cinq minutes, sur les deux dernières heures.
        this.rows(sql`
          select ${at(sql`t`)} as at, count(c.id)::int as entered
            from generate_series(date_bin('5 minutes', now(), 'epoch') - interval '115 minutes',
                                 now(), interval '5 minutes') t
            left join (select c.id, c.scanned_at from checkins c join gates g on g.id = c.gate_id
                        where g.event_id = ${id} and c.accepted) c
              on c.scanned_at >= t and c.scanned_at < t + interval '5 minutes'
           group by t order by t`),
        this.rows(sql`
          select id, ${at(sql`x.at`)} as at, gate, status, seat, category, desk from (
            select c.id, c.scanned_at as at, g.name as gate, c.desk,
                   case when c.accepted then 'ok' when c.cancelled_at is not null then 'undone' else 'used' end as status,
                   s.seat, s.category
              from checkins c join gates g on g.id = c.gate_id join order_seats s on s.id = c.seat_id
             where g.event_id = ${id}
            union all
            select r.id, r.created_at, g.name, false, r.reason, null, null
              from refusals r join gates g on g.id = r.gate_id where g.event_id = ${id}) x
           order by x.at desc, id limit ${LAST}`),
      ]);
    const sum = (list: Row[], key: string) =>
      list.reduce((n, r) => n + r[key], 0);
    return {
      now: new Date(),
      event,
      total: sum(categories, 'total'),
      entered: sum(categories, 'entered'),
      refused: sum(reasons, 'count'),
      recent: sum(gates, 'recent'),
      categories,
      gates: gates.filter((g) => !g.closed || g.entered || g.refused),
      reasons,
      rhythm,
      last: last.map(({ seat, ...r }) => ({
        ...r,
        place: seat ? placeLabel(seat).text : null,
      })),
    };
  }
}
