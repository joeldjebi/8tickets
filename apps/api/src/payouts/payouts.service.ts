import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { and, eq, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { type Column, toCsv, toXlsx } from '../common/sheet.js';
import { DB, type Database, type Tx } from '../db/db.module.js';
import { events, organizations, payouts, users } from '../db/schema.js';
import { PayoutMail } from '../mail/mails-gestion.js';

export const PAY_METHODS: Record<string, string> = {
  orange: 'Orange Money',
  mtn: 'MTN MoMo',
  moov: 'Moov Money',
  wave: 'Wave',
  virement: 'Virement bancaire',
  cheque: 'Chèque',
  especes: 'Espèces',
};
const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
/** « R-000012 » */
export const receiptNumber = (n: number) => `R-${String(n).padStart(6, '0')}`;
const iso = (column: SQL) =>
  sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

export interface Payout {
  id: string;
  number: string;
  orgId: string;
  organization: string;
  eventId: string;
  event: string;
  amountXof: number;
  method: string;
  reference: string | null;
  note: string | null;
  paidOn: string;
  by: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
}
export interface EventDue {
  id: string;
  title: string;
  startsAt: string;
  cancelled: boolean;
  past: boolean;
  orgId: string;
  organization: string;
  /** Part de l'organisateur sur les billets payés, commission retirée. */
  netXof: number;
  paidXof: number;
  /** Négatif : trop versé, par exemple avant une annulation. */
  dueXof: number;
}
export interface NewPayout {
  eventId: string;
  amountXof: number;
  method: string;
  reference?: string;
  note?: string;
  paidOn: string;
}

/** Ce que 8Tickets doit aux organisateurs, et ce qui leur a été versé. */
@Injectable()
export class PayoutsService {
  private readonly log = new Logger('Reversements');
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
  ) {}

  /** `org` : une seule structure, imposée par le serveur côté organisateur. */
  async overview(org?: string) {
    const [due, list] = await Promise.all([
      this.due(this.db, org),
      this.rows(org),
    ]);
    const organizers = [
      ...new Map(due.map((e) => [e.orgId, e.organization])),
    ].map(([id, name]) => {
      const own = due.filter((e) => e.orgId === id);
      const sum = (key: 'netXof' | 'paidXof' | 'dueXof', from = own) =>
        from.reduce((n, e) => n + e[key], 0);
      return {
        id,
        name,
        netXof: sum('netXof'),
        paidXof: sum('paidXof'),
        dueXof: sum('dueXof'),
        /** Seulement les événements passés ou annulés : à régler maintenant. */
        readyXof: Math.max(
          0,
          Math.min(
            sum('dueXof'),
            sum(
              'dueXof',
              own.filter((e) => e.past || e.cancelled),
            ),
          ),
        ),
      };
    });
    const total = (key: 'netXof' | 'paidXof' | 'dueXof' | 'readyXof') =>
      organizers.reduce((n, o) => n + o[key], 0);
    return {
      totals: {
        netXof: total('netXof'),
        paidXof: total('paidXof'),
        dueXof: total('dueXof'),
        readyXof: total('readyXof'),
      },
      organizers: organizers.sort((a, b) => b.dueXof - a.dueXof),
      events: due,
      list,
    };
  }

  /** Les événements de 8Tickets n'ont rien à recevoir de 8Tickets. */
  private async due(db: Database | Tx, org?: string, event?: string) {
    const { rows } = await db.execute<EventDue & Record<string, unknown>>(sql`
      select e.id, e.title, ${iso(sql`e.starts_at`)} as "startsAt",
             (e.status = 'cancelled') as cancelled, (e.starts_at <= now()) as past,
             g.id as "orgId", g.name as organization,
             (s.net - f.fees + r.part) as "netXof", p.paid as "paidXof",
             (s.net - f.fees + r.part - p.paid) as "dueXof"
        from events e
        join organizations g on g.id = e.organization_id
        cross join lateral (
          select coalesce(sum(o.total_xof - o.fee_xof - o.insurance_xof - o.commission_xof), 0)::float8 as net
            from orders o where o.event_id = e.id and o.status = 'paid') s
        cross join lateral (
          -- Frais de paiement des versements rendus, quand ils sont pour l'organisateur.
          select coalesce(sum(i.organizer_fee_xof), 0)::float8 as fees
            from instalment_plans i join orders o on o.id = i.order_id
           where o.event_id = e.id and i.organizer_fee_xof > 0) f
        cross join lateral (
          -- Part des frais de revente laissée à l'organisateur. Annulé, l'acheteur est remboursé de tout.
          select coalesce(sum(organizer_xof), 0)::float8 as part from resales
           where event_id = e.id and status = 'sold' and e.status <> 'cancelled') r
        cross join lateral (
          select coalesce(sum(amount_xof), 0)::float8 as paid
            from payouts where event_id = e.id and cancelled_at is null) p
       where (s.net <> 0 or p.paid <> 0 or f.fees <> 0)
         and not exists (select 1 from users u where u.organization_id = g.id and u.role = 'super_admin')
         ${org ? sql`and g.id = ${org}` : sql``}
         ${event ? sql`and e.id = ${event}` : sql``}
       order by e.starts_at desc, e.id`);
    return rows;
  }

  private async rows(org?: string, id?: string): Promise<Payout[]> {
    const { rows } = await this.db.execute<Record<string, any>>(sql`
      select p.id, p.number, p.organization_id as "orgId", g.name as organization,
             p.event_id as "eventId", e.title as event, p.amount_xof as "amountXof",
             p.method, p.reference, p.note, to_char(p.paid_on, 'YYYY-MM-DD') as "paidOn",
             u.name as by, ${iso(sql`p.cancelled_at`)} as "cancelledAt",
             p.cancel_reason as "cancelReason"
        from payouts p
        join organizations g on g.id = p.organization_id
        join events e on e.id = p.event_id
        left join users u on u.id = p.created_by
       where true ${org ? sql`and p.organization_id = ${org}` : sql``}
         ${id ? sql`and p.id = ${id}` : sql``}
       order by p.paid_on desc, p.number desc`);
    return rows.map((r) => ({
      ...r,
      number: receiptNumber(r.number),
      method: PAY_METHODS[r.method] ?? r.method,
    })) as Payout[];
  }

  async one(id: string, org?: string) {
    const [row] = await this.rows(org, id);
    if (!row) throw new NotFoundException('Reversement introuvable.');
    return row;
  }

  async create(me: CurrentUser, dto: NewPayout) {
    const day = new Date(`${dto.paidOn}T00:00:00Z`);
    // Le 31 février n'existe pas.
    if (day.toISOString().slice(0, 10) !== dto.paidOn)
      throw new BadRequestException('Entrez une date valable.');
    if (dto.paidOn > new Date().toISOString().slice(0, 10))
      throw new BadRequestException('La date du versement est dans le futur.');
    const [event] = await this.db
      .select({ org: events.organizationId, title: events.title })
      .from(events)
      .where(eq(events.id, dto.eventId));
    if (!event) throw new NotFoundException('Événement introuvable.');
    const id = await this.db.transaction(async (tx) => {
      // Un seul versement à la fois par structure : deux clics ne paient pas deux fois plus que dû.
      await tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.id, event.org))
        .for('update');
      const all = await this.due(tx, event.org);
      const own = all.find((e) => e.id === dto.eventId)?.dueXof ?? 0;
      const total = all.reduce((n, e) => n + e.dueXof, 0);
      const most = Math.max(0, Math.min(own, total));
      if (dto.amountXof > most)
        throw new BadRequestException(
          most
            ? `Il reste ${francs(most)} à reverser pour cet événement.`
            : 'Il ne reste rien à reverser pour cet événement.',
        );
      if (dto.reference) {
        const [same] = await tx
          .select({ number: payouts.number })
          .from(payouts)
          .where(
            and(
              eq(payouts.method, dto.method),
              eq(payouts.reference, dto.reference),
              isNull(payouts.cancelledAt),
            ),
          );
        if (same)
          throw new ConflictException(
            `Cette référence est déjà sur le reçu ${receiptNumber(same.number)}.`,
          );
      }
      const [row] = await tx
        .insert(payouts)
        .values({
          organizationId: event.org,
          eventId: dto.eventId,
          amountXof: dto.amountXof,
          method: dto.method,
          reference: dto.reference || null,
          note: dto.note || null,
          paidOn: dto.paidOn,
          createdBy: me.id,
        })
        .returning();
      return row.id;
    });
    const payout = await this.one(id);
    await this.audit.write(me, {
      topic: 'argent',
      action: `Reversement ${payout.number}`,
      organizationId: event.org,
      eventId: dto.eventId,
      changes: [
        { what: 'Montant', before: null, after: francs(payout.amountXof) },
        { what: 'Moyen', before: null, after: payout.method },
        ...(payout.reference
          ? [{ what: 'Référence', before: null, after: payout.reference }]
          : []),
      ],
    });
    void this.tell(payout).catch((e) =>
      this.log.error(`Reversement non annoncé : ${String(e)}`),
    );
    return payout;
  }

  private async tell(p: Payout) {
    const people = await this.db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(
        and(
          eq(users.organizationId, p.orgId),
          eq(users.role, 'organizer'),
          ne(users.access, 'assistant'),
        ),
      );
    for (const { name, email } of people)
      await this.mailer
        .send(PayoutMail, {
          to: { name, address: email },
          data: { ...p, name },
        })
        .catch((e) => this.log.error(`Reversement non annoncé : ${String(e)}`));
  }

  /** Saisi par erreur : le reçu reste visible, barré, et la somme redevient due. */
  async cancel(me: CurrentUser, id: string, reason: string) {
    const [done] = await this.db
      .update(payouts)
      .set({ cancelledAt: new Date(), cancelReason: reason })
      .where(and(eq(payouts.id, id), isNull(payouts.cancelledAt)))
      .returning();
    if (!done) throw new ConflictException('Ce reversement est déjà annulé.');
    const payout = await this.one(id);
    await this.audit.write(me, {
      topic: 'argent',
      action: `Reversement ${payout.number} annulé`,
      organizationId: payout.orgId,
      eventId: payout.eventId,
      changes: [
        { what: 'Montant', before: francs(payout.amountXof), after: null },
        { what: 'Motif', before: null, after: reason },
      ],
    });
    return payout;
  }

  async file(format: 'xlsx' | 'csv' = 'xlsx', org?: string) {
    const rows = await this.rows(org);
    const columns: Column<Payout>[] = [
      { title: 'Reçu', width: 12, value: (r) => r.number },
      {
        title: 'Date',
        width: 12,
        value: (r) => r.paidOn.split('-').reverse().join('/'),
      },
      ...(org
        ? []
        : [
            {
              title: 'Organisateur',
              width: 28,
              value: (r: Payout) => r.organization,
            },
          ]),
      { title: 'Événement', width: 34, value: (r) => r.event },
      { title: 'Montant', kind: 'xof', value: (r) => r.amountXof },
      { title: 'Moyen', width: 20, value: (r) => r.method },
      { title: 'Référence', width: 26, value: (r) => r.reference },
      { title: 'Note', width: 30, value: (r) => r.note },
      { title: 'État', value: (r) => (r.cancelledAt ? 'Annulé' : 'Versé') },
    ];
    return {
      name: `8tickets-reversements-${new Date().toISOString().slice(0, 10)}.${format}`,
      data:
        format === 'csv'
          ? toCsv(columns, rows)
          : toXlsx('Reversements', columns, rows),
    };
  }
}
