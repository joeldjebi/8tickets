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
import { Mailer } from '@nestjs/mail';
import { and, asc, eq, gt, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { type BuyerMessage, tellBuyer } from '../common/tell-buyer.js';
import { DB, type Database, type Tx } from '../db/db.module.js';
import {
  claims,
  events,
  insurers,
  orders,
  orderSeats,
  policies,
  resales,
  users,
} from '../db/schema.js';
import { placeLabel } from '../halls/plan.js';
import { InsuranceMail } from '../mail/mails-assurance.js';
import { isDuplicate } from '../orders/orders.service.js';
import { holderOf, owns } from '../passes/holder.js';
import { masked, maskedPhone } from '../passes/masked.js';
import { checkSigned } from '../passes/passes.service.js';
import { protectionOf } from '../passes/protection.js';
import { refOf } from '../passes/seal.js';
import { FirebaseSender } from '../push/firebase.sender.js';
import { closingOf, resaleRules } from '../resale/resale.rules.js';
import { activeOn, lockIdle, MAX_TRIES, usedSeats } from '../resale/resales.js';
import { accountsOf, type Claim } from './insurance.js';
import type { ClaimDto } from './insurance.dto.js';
import { insuranceRules, lastAskOf, resaleOf } from './insurance.rules.js';
import { ProofStore } from './proof.js';

const DAY = 86_400_000;
const PAGE = 40;
/** Au-delà, le client écrit à 8Tickets : chaque demande fait travailler quelqu'un. */
const MAX_ASKS = 3;
const USED = 'Le billet a servi à l’entrée.';
const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
const iso = (c: string) =>
  sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);

/** Demandes des clients assurés : dépôt, réponse de la compagnie, remise en vente, messages. */
@Injectable()
export class ClaimsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Demandes d’assurance');
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly firebase: FirebaseSender,
    private readonly audit: AuditService,
    private readonly proofs: ProofStore,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), 60_000);
  }
  async onApplicationShutdown() {
    clearInterval(this.timer);
    await this.running;
  }

  // ---------- Le client ----------
  async ask(token: string, dto: ClaimDto, proof?: Buffer) {
    const holder = await holderOf(this.db, token);
    if (holder.pass)
      throw new BadRequestException(
        'Seule la personne qui a payé ce billet peut demander son remboursement.',
      );
    const [event] = await this.db
      .select()
      .from(events)
      .where(eq(events.id, holder.order.eventId));
    // Accepté, le billet s'arrête : le téléphone qui le porte doit le demander lui-même.
    if ((await protectionOf(this.db, event)).secured)
      checkSigned(holder, dto, `8tickets/assurance/${dto.ref}/${dto.at}`);
    const find = async (db: Database | Tx) => {
      const seats = await db
        .select()
        .from(orderSeats)
        .where(eq(orderSeats.orderId, holder.order.id));
      const seat = seats.find((s) => refOf(s.id) === dto.ref);
      const [policy] = seat
        ? await db.select().from(policies).where(eq(policies.seatId, seat.id))
        : [];
      if (!seat?.active || !policy || holder.order.status !== 'paid')
        throw new NotFoundException('Ce billet n’est pas assuré.');
      if (!owns(holder, seat))
        throw new ConflictException('Ce billet n’est plus à vous.');
      if (
        event.status !== 'published' ||
        lastAskOf(policy.closeHours, event.startsAt) <= new Date()
      )
        throw new BadRequestException(
          'Il est trop tard pour demander un remboursement pour cet événement.',
        );
      if ((await usedSeats(db, [seat.id])).size)
        throw new ConflictException('Ce billet a déjà servi à l’entrée.');
      if (await activeOn(db, seat.id))
        throw new ConflictException(
          'Ce billet est en revente. Retirez-le de la vente pour demander un remboursement.',
        );
      const cover = policy.cases.find((c) => c.code === dto.code);
      if (!cover)
        throw new BadRequestException(
          'Ce cas n’est pas couvert par votre assurance.',
        );
      if ((await db.$count(claims, eq(claims.policyId, policy.id))) >= MAX_ASKS)
        throw new BadRequestException(
          'Vous avez déjà fait plusieurs demandes pour ce billet. Écrivez à 8Tickets.',
        );
      return { seat, policy, cover };
    };
    // Vérifié avant d'écrire le fichier, puis de nouveau une fois la place réservée.
    await find(this.db);
    const id = randomUUID();
    const { file, type } = await this.proofs.save(id, proof);
    const { answerHours } = await insuranceRules(this.db);
    let done;
    try {
      done = await this.db.transaction(async (tx) => {
        await lockSeats(tx, holder.order.id);
        const { seat, policy, cover } = await find(tx);
        await tx.insert(claims).values({
          id,
          policyId: policy.id,
          cause: cover.label,
          name: dto.name,
          note: dto.note || null,
          file,
          fileType: type,
          // Répondre après le début ne servirait à rien.
          dueAt: new Date(
            Math.min(
              Date.now() + answerHours * 3_600_000,
              event.startsAt.getTime(),
            ),
          ),
        });
        return { seat, policy, cover };
      });
    } catch (e) {
      await this.proofs.remove(id);
      if (isDuplicate(e))
        throw new ConflictException('Votre demande est déjà envoyée.');
      throw e;
    }
    void this.tellInsurer(done.policy.insurerId, {
      title: `Demande à traiter : ${event.title}`,
      lines: [
        `Un client demande le remboursement de son billet « ${placeLabel(done.seat.seat).text} », ${francs(done.policy.priceXof)}.`,
        `Raison : ${done.cover.label}.`,
      ],
      path: '/assurance/demandes',
      button: 'Répondre',
    });
    void this.run();
  }

  /** Il garde finalement son billet. Le justificatif est effacé tout de suite. */
  async cancel(token: string, ref: string) {
    const holder = await holderOf(this.db, token);
    if (holder.pass) throw new NotFoundException('Aucune demande en cours.');
    const file = await this.db.transaction(async (tx) => {
      const [found] = (
        await tx
          .select({ claim: claims, seatId: policies.seatId })
          .from(claims)
          .innerJoin(policies, eq(policies.id, claims.policyId))
          .where(
            and(
              eq(policies.orderId, holder.order.id),
              eq(claims.status, 'sent'),
            ),
          )
          .for('update', { of: claims })
      ).filter((c) => refOf(c.seatId) === ref);
      if (!found) throw new NotFoundException('Aucune demande en cours.');
      await this.change(tx, found.claim.id, {
        status: 'cancelled',
        file: null,
      });
      return found.claim.file;
    });
    if (file) await this.proofs.remove(file);
  }

  private change(tx: Tx | Database, id: string, set: Partial<Claim>) {
    return tx
      .update(claims)
      .set({ changedAt: new Date(), ...set })
      .where(eq(claims.id, id));
  }

  // ---------- La compagnie ----------
  async list(insurerId: string) {
    const { rows } = await this.db.execute<{
      seat: string;
      phone: string | null;
      email: string | null;
      priceXof: number;
    }>(sql`
      select c.id, c.status, c.cause, c.name, c.note, c.reason, (c.file is not null) as "hasFile",
             c.file_type as "fileType", (c.status = 'sent' and c.due_at < now()) as late,
             ${iso('c.created_at')} as "askedAt", ${iso('c.due_at')} as "dueAt",
             ${iso('c.changed_at')} as "changedAt", ${iso('c.refunded_at')} as "refundedAt",
             p.price_xof as "priceXof", p.premium_xof as "premiumXof",
             s.seat, s.category, o.phone, o.email, e.title as event, ${iso('e.starts_at')} as "startsAt",
             (e.status = 'cancelled') as "eventCancelled",
             r.status as resale, r.back_xof as "backXof", r.reason as "resaleReason",
             (c.status = 'accepted' and s.claimed_at is not null and e.status = 'published'
               and (r.id is null or r.status in ('refused', 'withdrawn'))
               and e.starts_at - make_interval(hours => ${(await resaleRules(this.db)).closeHours}::int) > now()) as "canResell"
        from claims c
        join policies p on p.id = c.policy_id
        join orders o on o.id = p.order_id
        join order_seats s on s.id = p.seat_id
        join events e on e.id = o.event_id
        left join lateral (select * from resales where claim_id = c.id order by created_at desc limit 1) r on true
       where p.insurer_id = ${insurerId} and c.status <> 'cancelled'
       order by (c.status = 'sent') desc, case when c.status = 'sent' then c.due_at end, c.changed_at desc
       limit 500`);
    const [insurer] = await this.db
      .select()
      .from(insurers)
      .where(eq(insurers.id, insurerId));
    return {
      list: rows.map((r) => ({
        ...r,
        place: placeLabel(r.seat).text,
        // Assez pour reconnaître un dossier : 8Tickets écrit au client et le rembourse.
        phone: r.phone && maskedPhone(r.phone),
        email: r.email && masked(r.email),
        /** Ce qui lui reviendrait en le revendant au même prix. */
        wouldXof: resaleOf(insurer, r.priceXof).backXof,
      })),
      totals: await this.totals(insurerId),
    };
  }

  private async totals(insurerId: string) {
    const [n] = (
      await this.db.execute<Record<string, number>>(sql`
        select count(*) filter (where c.status = 'sent')::int as open,
               count(*) filter (where c.status = 'sent' and c.due_at < now())::int as late,
               count(*) filter (where c.status = 'accepted')::int as accepted,
               count(*) filter (where c.status = 'refused')::int as refused,
               coalesce(sum(p.price_xof) filter (where c.status = 'accepted'
                 and c.changed_at >= date_trunc('month', now())), 0)::float8 as "monthXof"
          from claims c join policies p on p.id = c.policy_id
         where p.insurer_id = ${insurerId}`)
    ).rows;
    return n;
  }

  /** L'accueil de la compagnie. */
  async overview(insurerId: string) {
    const [[accounts], totals, [insurer], { rows: sold }] = await Promise.all([
      accountsOf(this.db, insurerId),
      this.totals(insurerId),
      this.db.select().from(insurers).where(eq(insurers.id, insurerId)),
      this.db.execute(sql`
        select e.id, e.title, ${iso('e.starts_at')} as "startsAt", count(*)::int as policies,
               sum(p.premium_xof)::float8 as "premiumsXof", sum(p.price_xof)::float8 as "coverXof",
               count(c.id)::int as claims
          from policies p join orders o on o.id = p.order_id join events e on e.id = o.event_id
          left join claims c on c.policy_id = p.id and c.status = 'accepted'
         where p.insurer_id = ${insurerId} and o.status = 'paid'
         group by e.id order by (e.starts_at <= now()), abs(extract(epoch from e.starts_at - now())) limit 50`),
    ]);
    return {
      accounts,
      totals,
      ready: !!insurer.offerAt,
      paused: !!insurer.pausedAt,
      open: (await insuranceRules(this.db)).on,
      events: sold,
    };
  }

  /** Les billets assurés, sans aucune coordonnée lisible. */
  async tickets(insurerId: string, page = 1) {
    const from = sql`
        from policies p join orders o on o.id = p.order_id
        join order_seats s on s.id = p.seat_id join events e on e.id = o.event_id
        left join claims c on c.policy_id = p.id and c.status in ('sent', 'accepted')
       where p.insurer_id = ${insurerId} and o.paid_at is not null`;
    const [{ rows }, { rows: totals }] = await Promise.all([
      this.db.execute<{ seat: string; email: string | null }>(sql`
        select p.id, e.title as event, ${iso('e.starts_at')} as "startsAt", ${iso('o.paid_at')} as "paidAt",
               s.seat, s.category, p.price_xof as "priceXof", p.premium_xof as "premiumXof",
               p.commission_xof as "commissionXof", o.email, c.status as claim,
               (e.status = 'cancelled') as cancelled
          ${from} order by o.paid_at desc, p.id limit ${PAGE} offset ${(page - 1) * PAGE}`),
      this.db.execute<{ total: number }>(
        sql`select count(*)::int as total ${from}`,
      ),
    ]);
    const { total } = totals[0];
    return {
      list: rows.map((r) => ({
        ...r,
        place: placeLabel(r.seat).text,
        email: r.email && masked(r.email),
      })),
      page,
      total,
      pages: Math.max(1, Math.ceil(total / PAGE)),
    };
  }

  /** Le justificatif, pour la compagnie qui doit répondre et elle seule. */
  async proof(insurerId: string, id: string) {
    const { claim } = await this.mine(this.db, insurerId, id);
    if (!claim.file)
      throw new NotFoundException('Ce justificatif a été effacé.');
    return { data: await this.proofs.open(claim.file), type: claim.fileType };
  }

  private async mine(db: Database | Tx, insurerId: string, id: string) {
    const [row] = await db
      .select({ claim: claims, policy: policies })
      .from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId))
      .where(and(eq(claims.id, id), eq(policies.insurerId, insurerId)));
    if (!row) throw new NotFoundException('Demande introuvable.');
    return row;
  }

  /** Oui : le client est remboursé, et son billet passe à la compagnie. */
  async accept(me: CurrentUser, id: string) {
    const insurerId = me.insurerId!;
    const { policy } = await this.db.transaction(async (tx) => {
      const { policy } = await this.mine(tx, insurerId, id);
      await lockSeats(tx, policy.orderId);
      const claim = await this.waiting(tx, id);
      if ((await usedSeats(tx, [policy.seatId])).size)
        throw new ConflictException(
          'Ce billet a déjà servi à l’entrée : il ne peut plus être remboursé.',
        );
      const now = new Date();
      // Même code : les téléphones des portes, eux, doivent le reconnaître pour l'oublier.
      await tx
        .update(orderSeats)
        .set({ claimedAt: now, holderAt: now })
        .where(eq(orderSeats.id, policy.seatId));
      await this.change(tx, claim.id, {
        status: 'accepted',
        decidedBy: me.id,
      });
      return { policy };
    });
    await this.note(me, policy, 'Remboursement accepté');
    void this.run();
    return this.list(insurerId);
  }

  async refuse(me: CurrentUser, id: string, reason: string) {
    const insurerId = me.insurerId!;
    const policy = await this.db.transaction(async (tx) => {
      const { policy } = await this.mine(tx, insurerId, id);
      await lockSeats(tx, policy.orderId);
      await this.waiting(tx, id);
      await this.change(tx, id, {
        status: 'refused',
        reason,
        decidedBy: me.id,
      });
      return policy;
    });
    await this.note(me, policy, 'Remboursement refusé', reason);
    void this.run();
    return this.list(insurerId);
  }

  private async waiting(tx: Tx, id: string) {
    const [claim] = await tx
      .select()
      .from(claims)
      .where(and(eq(claims.id, id), eq(claims.status, 'sent')))
      .for('update');
    if (!claim) throw new ConflictException('Cette demande est déjà traitée.');
    return claim;
  }

  private async note(
    me: CurrentUser,
    policy: typeof policies.$inferSelect,
    action: string,
    reason?: string,
  ) {
    const [order] = await this.db
      .select({ eventId: orders.eventId })
      .from(orders)
      .where(eq(orders.id, policy.orderId));
    // Sans structure : l'organisateur n'a pas à voir les dossiers d'assurance.
    await this.audit.write(me, {
      topic: 'assurance',
      action,
      eventId: order.eventId,
      changes: [
        { what: 'Billet', before: null, after: francs(policy.priceXof) },
        ...(reason ? [{ what: 'Motif', before: null, after: reason }] : []),
      ],
    });
  }

  // ---------- Remise en vente ----------
  /** Au même prix, sans supplément. Rien n'est public avant l'accord du super admin. */
  async resell(me: CurrentUser, id: string) {
    const insurerId = me.insurerId!;
    const { policy, event, seat } = await this.db.transaction(async (tx) => {
      const { claim, policy } = await this.mine(tx, insurerId, id);
      await lockSeats(tx, policy.orderId);
      const [seat] = await tx
        .select()
        .from(orderSeats)
        .where(eq(orderSeats.id, policy.seatId));
      const [event] = await tx
        .select()
        .from(events)
        .where(eq(events.id, seat.eventId));
      if (claim.status !== 'accepted' || !seat.claimedAt || !seat.active)
        throw new ConflictException('Ce billet n’est plus à vous.');
      if (
        event.status !== 'published' ||
        closingOf(await resaleRules(tx), event.startsAt) <= new Date()
      )
        throw new BadRequestException(
          'Il est trop tard pour remettre ce billet en vente.',
        );
      if ((await tx.$count(resales, eq(resales.claimId, id))) >= MAX_TRIES)
        throw new BadRequestException(
          'Ce billet a déjà été proposé trop de fois.',
        );
      const [insurer] = await tx
        .select()
        .from(insurers)
        .where(eq(insurers.id, insurerId));
      const { backXof, organizerXof } = resaleOf(insurer, policy.priceXof);
      const [made] = await tx
        .insert(resales)
        .values({
          eventId: event.id,
          seatId: seat.id,
          orderId: policy.orderId,
          claimId: id,
          status: 'requested',
          priceXof: policy.priceXof,
          markupXof: 0,
          feeXof: 0,
          backXof,
          organizerXof,
        })
        .onConflictDoNothing()
        .returning();
      if (!made) throw new ConflictException('Ce billet est déjà proposé.');
      return { policy, event, seat };
    });
    await this.note(me, policy, 'Remise en vente demandée');
    void this.tellTeam({
      title: `Remise en vente à valider : ${event.title}`,
      lines: [
        `« ${me.organization} » veut revendre le billet « ${placeLabel(seat.seat).text} » au même prix, ${francs(policy.priceXof)}.`,
        'Il ne sera en vente qu’après votre accord.',
      ],
      path: '/admin/reventes',
      button: 'Répondre',
    });
    return this.list(insurerId);
  }

  async stopResale(me: CurrentUser, id: string) {
    const insurerId = me.insurerId!;
    await this.db.transaction(async (tx) => {
      await this.mine(tx, insurerId, id);
      const [found] = await tx
        .select({ id: resales.id })
        .from(resales)
        .where(
          and(
            eq(resales.claimId, id),
            inArray(resales.status, ['requested', 'listed']),
          ),
        );
      if (!found) throw new NotFoundException('Ce billet n’est pas en vente.');
      await lockIdle(tx, found.id);
      await tx
        .update(resales)
        .set({ status: 'withdrawn', changedAt: new Date() })
        .where(eq(resales.id, found.id));
    });
    return this.list(insurerId);
  }

  // ---------- Chaque minute ----------
  /** Un seul passage à la fois. */
  run() {
    return (this.running ??= this.sweep()
      .catch((e) => this.log.error(String(e)))
      .finally(() => (this.running = undefined)));
  }

  private async sweep() {
    await this.closeUsed();
    await this.erase();
    await this.tellAll();
  }

  /** Le client est venu avec son billet : sa demande n'a plus d'objet. */
  private async closeUsed() {
    const open = await this.db
      .select({ id: claims.id, seatId: policies.seatId })
      .from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId))
      .where(eq(claims.status, 'sent'));
    const used = await usedSeats(
      this.db,
      open.map((c) => c.seatId),
    );
    for (const c of open)
      if (used.has(c.seatId))
        await this.db
          .update(claims)
          .set({ status: 'closed', reason: USED, changedAt: new Date() })
          .where(and(eq(claims.id, c.id), eq(claims.status, 'sent')));
  }

  private async erase() {
    const { keepDays } = await insuranceRules(this.db);
    const old = await this.db
      .select({ id: claims.id, file: claims.file })
      .from(claims)
      .where(
        and(
          isNotNull(claims.file),
          inArray(claims.status, ['accepted', 'refused', 'closed']),
          lt(claims.changedAt, new Date(Date.now() - keepDays * DAY)),
        ),
      )
      .limit(200);
    for (const { id, file } of old) {
      await this.proofs.remove(file!);
      await this.db.update(claims).set({ file: null }).where(eq(claims.id, id));
    }
  }

  private async tellAll() {
    const { db, mailer, firebase, log } = this;
    const week = new Date(Date.now() - 7 * DAY);
    const list = await this.db
      .select({
        claim: claims,
        priceXof: policies.priceXof,
        insurer: insurers.name,
        order: orders,
        event: events,
        seat: orderSeats.seat,
      })
      .from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId))
      .innerJoin(insurers, eq(insurers.id, policies.insurerId))
      .innerJoin(orders, eq(orders.id, policies.orderId))
      .innerJoin(events, eq(events.id, orders.eventId))
      .innerJoin(orderSeats, eq(orderSeats.id, policies.seatId))
      .where(
        and(
          or(gt(claims.changedAt, week), gt(claims.refundedAt, week)),
          inArray(claims.status, ['sent', 'accepted', 'refused', 'closed']),
          sql`${claims.toldAs} is distinct from (case when ${claims.refundedAt} is not null then 'refunded' else ${claims.status} end)`,
          // Remis « à faire » après une erreur : le client ne reçoit pas deux fois la nouvelle.
          sql`${claims.toldAs} is distinct from 'refunded'`,
        ),
      )
      .orderBy(asc(claims.changedAt));
    for (const { claim: c, priceXof, insurer, order, event, seat } of list) {
      const what = c.refundedAt ? 'refunded' : c.status;
      const place = placeLabel(seat).text;
      const messages: Record<string, BuyerMessage> = {
        sent: {
          title: `Demande envoyée : ${event.title}`,
          lines: [
            `« ${insurer} » étudie votre demande pour le billet « ${place} ».`,
            'En attendant sa réponse, votre billet reste valable.',
          ],
          button: 'Suivre ma demande',
        },
        accepted: {
          title: `Demande acceptée : ${event.title}`,
          lines: [
            `Vous récupérez ${francs(priceXof)} pour votre billet « ${place} », sur le numéro qui a payé.`,
            'Ce billet ne permet plus d’entrer. Nous vous écrirons quand l’argent sera parti.',
          ],
          button: 'Suivre mon argent',
        },
        refused: {
          title: `Demande refusée : ${event.title}`,
          lines: [
            `« ${insurer} » n’a pas accepté votre demande pour le billet « ${place} ». Motif : ${c.reason}`,
            'Votre billet reste à vous et ouvre l’entrée.',
          ],
          button: 'Voir mon billet',
        },
        closed: {
          title: `Fin de votre demande : ${event.title}`,
          lines: [
            `Votre demande pour le billet « ${place} » s’est arrêtée. ${c.reason}`,
          ],
          button: 'Voir le détail',
        },
        refunded: {
          title: `${francs(priceXof)} envoyés`,
          lines: [
            `L’argent de votre billet « ${place} » pour ${event.title} est parti.${c.refundReference ? ` Référence : ${c.refundReference}.` : ''}`,
          ],
          button: 'Voir le détail',
        },
      };
      // Noté avant l'envoi, et remis comme avant si rien n'est parti.
      const mine = eq(claims.id, c.id);
      await this.db.update(claims).set({ toldAs: what }).where(mine);
      if (
        !(await tellBuyer({ db, mailer, firebase, log }, order, messages[what]))
      )
        await this.db.update(claims).set({ toldAs: c.toldAs }).where(mine);
    }
  }

  private async tellInsurer(insurerId: string, data: InsuranceAsk) {
    await this.write(eq(users.insurerId, insurerId), data);
  }
  private async tellTeam(data: InsuranceAsk) {
    await this.write(
      and(eq(users.role, 'super_admin'), eq(users.access, 'owner'))!,
      data,
    );
  }
  private async write(who: ReturnType<typeof eq>, data: InsuranceAsk) {
    const people = await this.db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(who);
    for (const { name, email } of people)
      await this.mailer
        .send(InsuranceMail, { to: { name, address: email }, data })
        .catch((e) => this.log.error(`Demande non annoncée : ${String(e)}`));
  }
}
type InsuranceAsk = Parameters<InsuranceMail['render']>[0];

/** Toujours les places d'abord, dans le même ordre, comme pour un envoi : pas de blocage croisé. */
const lockSeats = (tx: Tx, orderId: string) =>
  tx
    .select({ id: orderSeats.id })
    .from(orderSeats)
    .where(eq(orderSeats.orderId, orderId))
    .orderBy(asc(orderSeats.id))
    .for('update');
