import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { DB, type Database } from '../db/db.module.js';
import {
  type Change,
  events,
  insurerEvents,
  insurerMoves,
  insurers,
  invitations,
  users,
} from '../db/schema.js';
import { InsurerMail } from '../mail/mails-assurance.js';
import { toBp, toPercent } from '../orders/commission.js';
import { PAY_METHODS } from '../payouts/payouts.service.js';
import { accountsOf, type Insurer } from './insurance.js';
import type { InsurerDto, MoveDto, OfferDto } from './insurance.dto.js';
import {
  CASES,
  insuranceRules,
  type InsuranceRules,
  setInsuranceRules,
} from './insurance.rules.js';

/** Durée du lien d'accès envoyé par e-mail. */
const HOURS = 48;
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
const pc = (bp: number) => `${toPercent(bp)} %`.replace('.', ',');

/** Les compagnies : créées par le super admin, qui fixe l'accord ; l'offre est à elles. */
@Injectable()
export class InsurersService {
  private readonly log = new Logger('Assurances');
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
  ) {}

  // ---------- Super admin ----------
  async setRules(rules: InsuranceRules) {
    await setInsuranceRules(this.db, rules);
    return insuranceRules(this.db);
  }

  async overview() {
    const [rules, list, accounts, joined, waiting, open] = await Promise.all([
      insuranceRules(this.db),
      this.db.select().from(insurers).orderBy(asc(insurers.createdAt)),
      accountsOf(this.db),
      this.db
        .selectDistinct({ id: users.insurerId })
        .from(users)
        .where(eq(users.role, 'insurer')),
      this.db
        .select({ id: invitations.insurerId, until: invitations.expiresAt })
        .from(invitations)
        .where(gt(invitations.expiresAt, new Date())),
      this.db
        .execute<{ id: string; open: number; late: number }>(
          sql`select p.insurer_id as id, count(*)::int as open,
                     (count(*) filter (where c.due_at < now()))::int as late
                from claims c join policies p on p.id = c.policy_id
               where c.status = 'sent' group by 1`,
        )
        .then((r) => r.rows),
    ]);
    return {
      rules,
      list: list.map((i) => ({
        ...agreement(i),
        ...offerOf(i),
        createdAt: i.createdAt,
        paused: !!i.pausedAt,
        /** Quelqu'un a créé son mot de passe. */
        joined: joined.some((j) => j.id === i.id),
        linkUntil: waiting.find((w) => w.id === i.id)?.until ?? null,
        accounts: accounts.find((a) => a.id === i.id)!,
        open: open.find((o) => o.id === i.id)?.open ?? 0,
        late: open.find((o) => o.id === i.id)?.late ?? 0,
      })),
    };
  }

  async create(me: CurrentUser, dto: InsurerDto) {
    await this.free(dto.email);
    const [insurer] = await this.db
      .insert(insurers)
      .values({ ...deal(dto), name: dto.name, email: dto.email, cases: CASES })
      .returning();
    await this.note(me, 'Assurance créée', dto.name, [
      { what: 'E-mail', before: null, after: dto.email },
      ...said(null, insurer),
    ]);
    return this.invite(insurer);
  }

  async update(me: CurrentUser, id: string, dto: InsurerDto) {
    const before = await this.find(id);
    const joined = await this.joined(id);
    const moved = dto.email !== before.email;
    if (moved && !joined) await this.free(dto.email);
    const set = deal(dto);
    const [after] = await this.db
      .update(insurers)
      .set({
        ...set,
        name: dto.name,
        email: dto.email,
        // Le taux de la compagnie ne dépasse jamais le nouveau maximum.
        rateBp: sql`least(${insurers.rateBp}, ${set.maxBp}::int)`,
      })
      .where(eq(insurers.id, id))
      .returning();
    const changes = [
      { what: 'Nom', before: before.name, after: after.name },
      { what: 'E-mail', before: before.email, after: after.email },
      ...said(before, after),
    ].filter((c) => c.before !== c.after);
    if (changes.length)
      await this.note(me, 'Assurance modifiée', after.name, changes);
    if (moved && !joined) return this.invite(after);
    return { ...(await this.overview()), sent: null };
  }

  /** Un nouveau lien remplace le précédent. */
  async send(id: string) {
    const insurer = await this.find(id);
    if (await this.joined(id))
      throw new ConflictException('Cette compagnie a déjà créé son accès.');
    return this.invite(insurer);
  }

  async pause(me: CurrentUser, id: string, on: boolean) {
    const insurer = await this.find(id);
    if (!insurer.pausedAt !== on) {
      await this.db
        .update(insurers)
        .set({ pausedAt: on ? null : new Date() })
        .where(eq(insurers.id, id));
      await this.note(
        me,
        on ? 'Assurance remise en vente' : 'Assurance arrêtée',
        insurer.name,
      );
    }
    return { ...(await this.overview()), sent: null };
  }

  private async invite(insurer: Insurer) {
    const token = randomBytes(24).toString('base64url');
    const tokenHash = digest(token);
    await this.db.transaction(async (tx) => {
      await tx.delete(invitations).where(eq(invitations.insurerId, insurer.id));
      await tx.insert(invitations).values({
        insurerId: insurer.id,
        email: insurer.email,
        access: 'owner',
        tokenHash,
        expiresAt: new Date(Date.now() + HOURS * 3_600_000),
      });
    });
    let sent = true;
    try {
      await this.mailer.send(InsurerMail, {
        to: { name: insurer.name, address: insurer.email },
        data: {
          name: insurer.name,
          email: insurer.email,
          token,
          hours: HOURS,
        },
      });
    } catch (e) {
      sent = false;
      this.log.error(`Accès non envoyé : ${String(e)}`);
      await this.db
        .delete(invitations)
        .where(eq(invitations.tokenHash, tokenHash));
    }
    return { ...(await this.overview()), sent };
  }

  private async free(email: string) {
    if (await this.db.$count(users, eq(users.email, email)))
      throw new ConflictException(
        'Cette adresse a déjà un compte 8Tickets. Utilisez une autre adresse.',
      );
  }
  private async joined(id: string) {
    return (await this.db.$count(users, eq(users.insurerId, id))) > 0;
  }
  private async find(id: string) {
    const [insurer] = await this.db
      .select()
      .from(insurers)
      .where(eq(insurers.id, id));
    if (!insurer) throw new NotFoundException('Assurance introuvable.');
    return insurer;
  }
  private note(
    me: CurrentUser,
    action: string,
    name: string,
    changes: Change[] = [],
  ) {
    return this.audit.write(me, {
      topic: 'assurance',
      action: `${action} : ${name}`,
      changes,
    });
  }

  // ---------- Un événement ----------
  async event(id: string) {
    const [event] = await this.db
      .select({ off: events.insuranceOff })
      .from(events)
      .where(eq(events.id, id));
    if (!event) throw new NotFoundException('Événement introuvable.');
    const [{ sold, asked }] = (
      await this.db.execute<{ sold: number; asked: number }>(sql`
        select count(distinct p.id)::int as sold, count(c.id)::int as asked
          from policies p join orders o on o.id = p.order_id
          left join claims c on c.policy_id = p.id and c.status <> 'cancelled'
         where o.event_id = ${id} and o.paid_at is not null`)
    ).rows;
    return {
      on: !event.off,
      general: (await insuranceRules(this.db)).on,
      sold,
      asked,
    };
  }
  async setEvent(id: string, on: boolean) {
    await this.db
      .update(events)
      .set({ insuranceOff: !on })
      .where(eq(events.id, id));
    return this.event(id);
  }

  // ---------- L'argent ----------
  async money(id: string) {
    const insurer = await this.find(id);
    const [[accounts], moves] = await Promise.all([
      accountsOf(this.db, id),
      this.db
        .select({
          id: insurerMoves.id,
          kind: insurerMoves.kind,
          amountXof: insurerMoves.amountXof,
          method: insurerMoves.method,
          reference: insurerMoves.reference,
          paidOn: insurerMoves.paidOn,
          cancelledAt: insurerMoves.cancelledAt,
        })
        .from(insurerMoves)
        .where(eq(insurerMoves.insurerId, id))
        .orderBy(desc(insurerMoves.paidOn), desc(insurerMoves.createdAt)),
    ]);
    return {
      id,
      name: insurer.name,
      accounts,
      moves: moves.map((m) => ({
        ...m,
        method: PAY_METHODS[m.method] ?? m.method,
      })),
    };
  }

  /** On ne verse jamais l'argent qui doit encore servir à rembourser des clients. */
  async move(me: CurrentUser, id: string, dto: MoveDto) {
    const day = new Date(`${dto.paidOn}T00:00:00Z`);
    if (day.toISOString().slice(0, 10) !== dto.paidOn)
      throw new BadRequestException('Entrez une date valable.');
    if (dto.paidOn > new Date().toISOString().slice(0, 10))
      throw new BadRequestException('Cette date est dans le futur.');
    const insurer = await this.db.transaction(async (tx) => {
      const [insurer] = await tx
        .select()
        .from(insurers)
        .where(eq(insurers.id, id))
        .for('update');
      if (!insurer) throw new NotFoundException('Assurance introuvable.');
      if (dto.kind === 'payout') {
        const [{ keptXof, dueXof }] = await accountsOf(tx, id);
        const most = Math.max(0, keptXof - dueXof);
        if (dto.amountXof > most)
          throw new BadRequestException(
            most
              ? `Vous pouvez lui verser ${francs(most)} au plus.`
              : 'Il n’y a rien à lui verser pour le moment.',
          );
      }
      await tx.insert(insurerMoves).values({
        insurerId: id,
        kind: dto.kind,
        amountXof: dto.amountXof,
        method: dto.method,
        reference: dto.reference || null,
        paidOn: dto.paidOn,
        createdBy: me.id,
      });
      return insurer;
    });
    await this.note(
      me,
      dto.kind === 'payout' ? 'Versé à l’assurance' : 'Reçu de l’assurance',
      insurer.name,
      [
        { what: 'Montant', before: null, after: francs(dto.amountXof) },
        { what: 'Moyen', before: null, after: PAY_METHODS[dto.method] },
      ],
    );
    return this.money(id);
  }

  async undoMove(me: CurrentUser, id: string, moveId: string) {
    const [done] = await this.db
      .update(insurerMoves)
      .set({ cancelledAt: new Date() })
      .where(
        and(
          eq(insurerMoves.id, moveId),
          eq(insurerMoves.insurerId, id),
          isNull(insurerMoves.cancelledAt),
        ),
      )
      .returning();
    if (!done) throw new ConflictException('Cette ligne est déjà annulée.');
    await this.note(me, 'Mouvement annulé', (await this.find(id)).name, [
      { what: 'Montant', before: francs(done.amountXof), after: null },
    ]);
    return this.money(id);
  }

  // ---------- La compagnie ----------
  async offer(id: string) {
    const insurer = await this.find(id);
    const [chosen, choices, rules] = await Promise.all([
      this.db
        .select({ id: insurerEvents.eventId })
        .from(insurerEvents)
        .where(eq(insurerEvents.insurerId, id)),
      this.db
        .select({
          id: events.id,
          title: events.title,
          startsAt: events.startsAt,
        })
        .from(events)
        .where(
          and(eq(events.status, 'published'), gt(events.startsAt, new Date())),
        )
        .orderBy(asc(events.startsAt)),
      insuranceRules(this.db),
    ]);
    return {
      ...offerOf(insurer),
      ...agreement(insurer),
      events: chosen.map((c) => c.id),
      choices,
      usual: CASES,
      /** Vendue en ce moment : ouverte par 8Tickets, et la compagnie n'est pas arrêtée. */
      open: rules.on && !insurer.pausedAt,
    };
  }

  async setOffer(me: CurrentUser, id: string, dto: OfferDto) {
    const before = await this.find(id);
    const rateBp = toBp(dto.ratePercent);
    if (!rateBp) throw new BadRequestException('Entrez votre taux.');
    if (rateBp > before.maxBp)
      throw new BadRequestException(
        `Votre taux ne peut pas dépasser ${pc(before.maxBp)}.`,
      );
    const after = await this.db.transaction(async (tx) => {
      const [after] = await tx
        .update(insurers)
        .set({
          rateBp,
          minPriceXof: dto.minPriceXof,
          cases: dto.cases.map(({ code, label, proof }) => ({
            code,
            label,
            proof,
          })),
          closeHours: dto.closeHours,
          offerAt: before.offerAt ?? new Date(),
        })
        .where(eq(insurers.id, id))
        .returning();
      await tx.delete(insurerEvents).where(eq(insurerEvents.insurerId, id));
      if (dto.events.length) {
        const known = await tx
          .select({ id: events.id })
          .from(events)
          .where(inArray(events.id, dto.events));
        if (known.length !== dto.events.length)
          throw new BadRequestException('Un de ces événements n’existe plus.');
        await tx
          .insert(insurerEvents)
          .values(dto.events.map((eventId) => ({ insurerId: id, eventId })));
      }
      return after;
    });
    const list = (i: Insurer) => i.cases.map((c) => c.label).join(', ');
    const first = !before.offerAt;
    const changes = [
      { what: 'Taux', before: pc(before.rateBp), after: pc(after.rateBp) },
      {
        what: 'Prix minimum',
        before: francs(before.minPriceXof),
        after: francs(after.minPriceXof),
      },
      { what: 'Cas remboursés', before: list(before), after: list(after) },
      {
        what: 'Dernier moment',
        before: `${before.closeHours} h`,
        after: `${after.closeHours} h`,
      },
      ...(dto.events.length
        ? [
            {
              what: 'Événements',
              before: null,
              after: `${dto.events.length} choisis`,
            },
          ]
        : []),
    ].filter((c) => first || c.before !== c.after);
    await this.note(
      me,
      'Offre enregistrée',
      after.name,
      changes.map((c) => ({ ...c, before: first ? null : c.before })),
    );
    return this.offer(id);
  }
}

const agreement = (i: Insurer) => ({
  id: i.id,
  name: i.name,
  email: i.email,
  commissionPercent: toPercent(i.commissionBp),
  maxPercent: toPercent(i.maxBp),
  resalePercent: toPercent(i.resaleBp),
  organizerPercent: toPercent(i.organizerBp),
});
const offerOf = (i: Insurer) => ({
  ratePercent: toPercent(i.rateBp),
  minPriceXof: i.minPriceXof,
  cases: i.cases,
  closeHours: i.closeHours,
  offerAt: i.offerAt,
});
function deal(dto: InsurerDto) {
  if (dto.resalePercent + dto.organizerPercent > 100)
    throw new BadRequestException(
      'Sur une remise en vente, votre part et celle de l’organisateur dépassent 100 %.',
    );
  return {
    commissionBp: toBp(dto.commissionPercent),
    maxBp: toBp(dto.maxPercent),
    resaleBp: toBp(dto.resalePercent),
    organizerBp: toBp(dto.organizerPercent),
  };
}
const said = (before: Insurer | null, after: Insurer): Change[] =>
  (
    [
      ['Commission de 8Tickets', 'commissionBp'],
      ['Taux maximum', 'maxBp'],
      ['Part de 8Tickets à la revente', 'resaleBp'],
      ['Part de l’organisateur à la revente', 'organizerBp'],
    ] as const
  ).map(([what, key]) => ({
    what,
    before: before && pc(before[key]),
    after: pc(after[key]),
  }));
