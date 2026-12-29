import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  sql,
  sum,
} from 'drizzle-orm';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { type Column, toCsv, toXlsx } from '../common/sheet.js';
import { DB, type Database } from '../db/db.module.js';
import {
  events,
  orders,
  paymentMethods,
  paymentProviders,
  payments,
  providerMethods,
} from '../db/schema.js';
import type { PayDto } from '../orders/orders.dto.js';
import { OrdersService } from '../orders/orders.service.js';
import { TicketMailService } from '../orders/ticket-mail.service.js';
import {
  METHODS,
  PROVIDERS,
  type Method,
  type PaymentProvider,
  type Transaction,
} from './provider.js';

const DAY = 24 * 3600_000;
const PRICE = 'Le prix vient de changer. Vérifiez-le, puis réessayez.';

@Injectable()
export class PaymentsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly log = new Logger('Paiements');
  private readonly site: string;
  private readonly secret: string;
  private timers: NodeJS.Timeout[] = [];
  /** Au démarrage, on remonte trois jours : une panne a pu durer. */
  private lookBack = 3 * DAY;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PROVIDERS) private readonly providers: PaymentProvider[],
    private readonly orders: OrdersService,
    private readonly mails: TicketMailService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.site = config.getOrThrow<string>('WEB_ORIGIN');
    this.secret =
      config.get<string>('FINEOPAY_CALLBACK_TOKEN')?.trim() ||
      randomBytes(32).toString('hex');
  }

  onApplicationBootstrap() {
    const every = (ms: number, task: () => Promise<void>) =>
      setInterval(() => {
        task().catch((e: Error) => this.log.error(e.message));
      }, ms);
    this.timers = [
      every(60_000, () => this.catchUp()),
      // Un acheteur attend peut-être devant son écran : sans notification, on cherche vite.
      every(15_000, () => this.findLost(DAY / 96)),
    ];
  }
  onApplicationShutdown() {
    this.timers.forEach(clearInterval);
  }

  // ---------- Réglages du super admin ----------
  async settings() {
    const [on, routes, cuts] = await Promise.all([
      this.db.select().from(paymentProviders),
      this.db.select().from(paymentMethods),
      this.db.select().from(providerMethods),
    ]);
    /** Sans ligne, un moyen est actif chez son prestataire. */
    const offered = (provider: string, method: Method) =>
      cuts.find((c) => c.provider === provider && c.method === method)
        ?.enabled ?? true;
    // Le simulateur n'existe pas en production : il ne doit même pas s'y afficher.
    const known = this.providers
      .filter((p) => p.code !== 'simulator' || p.configured)
      .map((p) => ({
        code: p.code,
        name: p.name,
        methods: p.methods,
        test: p.test,
        configured: p.configured,
        enabled:
          on.find((r) => r.code === p.code)?.enabled ?? p.enabledByDefault,
      }));
    const methods = (Object.keys(METHODS) as Method[]).map((code) => {
      const route = routes.find((r) => r.method === code);
      const usable = known.filter(
        (p) =>
          p.enabled &&
          p.configured &&
          p.methods.includes(code) &&
          offered(p.code, code),
      );
      const enabled = route?.enabled ?? true;
      const chosen = route?.provider ?? null;
      return {
        code,
        name: METHODS[code],
        enabled,
        /** Choix du super admin ; null = automatique. */
        provider: chosen,
        /** Prestataire qui encaisse réellement ; null = moyen indisponible. */
        active: enabled
          ? ((chosen ? usable.find((p) => p.code === chosen) : usable[0])
              ?.code ?? null)
          : null,
        /** Le nom de l'opérateur s'affiche près de son logo. */
        showLabel: route?.showLabel ?? true,
      };
    });
    const providers = known.map((p) => ({
      ...p,
      /** Les moyens de ce prestataire : coupés chez lui ou non, et encaissés par lui ou par un autre. */
      offers: p.methods.map((code) => ({
        code,
        name: METHODS[code],
        enabled: offered(p.code, code),
        active: methods.find((m) => m.code === code)?.active === p.code,
      })),
    }));
    return {
      providers,
      methods,
      emailRequired: await this.orders.emailRequired(),
    };
  }

  /** Coupe ou rétablit un moyen chez un prestataire. */
  async setProviderMethod(code: string, method: string, enabled: boolean) {
    const provider = this.providers.find((p) => p.code === code);
    if (!provider) throw new NotFoundException('Prestataire inconnu.');
    if (!provider.methods.includes(method as Method))
      throw new NotFoundException('Ce prestataire ne propose pas ce moyen.');
    await this.db.transaction(async (tx) => {
      await tx
        .insert(providerMethods)
        .values({ provider: code, method, enabled })
        .onConflictDoUpdate({
          target: [providerMethods.provider, providerMethods.method],
          set: { enabled },
        });
      // Un moyen qu'on rallume ne doit pas rester caché par l'ancien réglage global.
      if (enabled)
        await tx
          .update(paymentMethods)
          .set({ enabled: true })
          .where(eq(paymentMethods.method, method));
      // Le prestataire imposé ne propose plus ce moyen : retour à l'automatique.
      else
        await tx
          .update(paymentMethods)
          .set({ provider: null })
          .where(
            and(
              eq(paymentMethods.method, method),
              eq(paymentMethods.provider, code),
            ),
          );
    });
    return this.settings();
  }

  /** Affiche ou masque le nom de l'opérateur sur la page de paiement. */
  async setLabel(method: string, showLabel: boolean) {
    if (!(method in METHODS))
      throw new NotFoundException('Moyen de paiement inconnu.');
    await this.db
      .insert(paymentMethods)
      .values({ method, enabled: true, showLabel })
      .onConflictDoUpdate({
        target: paymentMethods.method,
        set: { showLabel },
      });
    return this.settings();
  }

  async setProvider(code: string, enabled: boolean) {
    if (!this.providers.some((p) => p.code === code))
      throw new NotFoundException('Prestataire inconnu.');
    await this.db
      .insert(paymentProviders)
      .values({ code, enabled })
      .onConflictDoUpdate({ target: paymentProviders.code, set: { enabled } });
    return this.settings();
  }

  async setMethod(method: string, enabled: boolean, provider: string | null) {
    if (!(method in METHODS))
      throw new NotFoundException('Moyen de paiement inconnu.');
    if (
      provider &&
      !this.providers.some(
        (p) => p.code === provider && p.methods.includes(method as Method),
      )
    )
      throw new BadRequestException(
        'Ce prestataire ne propose pas ce moyen de paiement.',
      );
    await this.db
      .insert(paymentMethods)
      .values({ method, enabled, provider })
      .onConflictDoUpdate({
        target: paymentMethods.method,
        set: { enabled, provider },
      });
    return this.settings();
  }

  async setEmailRequired(required: boolean) {
    await this.orders.setEmailRequired(required);
    return this.settings();
  }

  /** Ce que la page de paiement propose à l'acheteur. */
  async options() {
    const { methods, providers } = await this.settings();
    return {
      feeXof: this.orders.feeXof,
      methods: methods.flatMap((m) => {
        const p = providers.find((x) => x.code === m.active);
        return p
          ? [
              {
                code: m.code,
                name: m.name,
                provider: p.name,
                test: p.test,
                showLabel: m.showLabel,
              },
            ]
          : [];
      }),
    };
  }

  // ---------- Paiement ----------
  async start(token: string, dto: PayDto) {
    const found = await this.orders.byToken(token);
    await this.orders.checkEmail(found.eventId, dto.email ?? found.email);
    if (found.totalXof === 0) {
      const order = await this.orders.startPayment(found.id, dto);
      await this.db.transaction(async (tx) => {
        const [now] = await tx
          .select({ totalXof: orders.totalXof })
          .from(orders)
          .where(eq(orders.id, order.id))
          .for('update');
        // Un code promo a pu être retiré entre-temps : rien n'est donné par erreur.
        if (now.totalXof) throw new ConflictException(PRICE);
        await this.orders.markPaid(tx, order.id);
      });
      this.mails.deliver();
      return { url: null };
    }
    const { methods } = await this.settings();
    const active = methods.find((m) => m.code === dto.method)?.active;
    const provider = this.providers.find((p) => p.code === active);
    if (!provider)
      throw new BadRequestException(
        'Ce moyen de paiement n’est pas disponible pour le moment.',
      );
    if (dto.method !== 'card' && !dto.phone)
      throw new BadRequestException('Entrez votre numéro Mobile Money.');

    const order = await this.orders.startPayment(found.id, dto);
    const [event] = await this.db
      .select({ title: events.title })
      .from(events)
      .where(eq(events.id, order.eventId));
    const ref = `8T${randomBytes(10).toString('hex').toUpperCase()}`;
    const [payment] = await this.db
      .insert(payments)
      .values({
        orderId: order.id,
        provider: provider.code,
        method: dto.method,
        ref,
        amountXof: order.totalXof,
      })
      .returning();
    // Un code promo appliqué au même instant : le client ne paie jamais l'ancien prix.
    const [now] = await this.db
      .select({ totalXof: orders.totalXof })
      .from(orders)
      .where(eq(orders.id, order.id))
      .for('share');
    if (now.totalXof !== payment.amountXof) {
      await this.db
        .update(payments)
        .set({ status: 'failed' })
        .where(eq(payments.id, payment.id));
      throw new ConflictException(PRICE);
    }
    try {
      const url = await provider.createCheckout({
        ref,
        amountXof: order.totalXof,
        title: event.title,
        method: dto.method,
        // Depuis l'app, cette page rouvre l'app.
        returnUrl: `${this.site}/${dto.app ? 'retour-app' : 'commande'}/${token}/${ref}`,
        callbackUrl: `${this.site}/api/payments/callback/${provider.code}/${ref}/${this.sign(ref)}`,
      });
      return { url };
    } catch (error) {
      this.log.error(`${provider.name}, ${ref} : ${(error as Error).message}`);
      await this.db
        .update(payments)
        .set({ status: 'failed' })
        .where(eq(payments.id, payment.id));
      throw new BadGatewayException(
        `${provider.name} ne répond pas. Réessayez, ou choisissez un autre moyen de paiement.`,
      );
    }
  }

  /** Retour de l'acheteur : on vérifie la transaction annoncée par le lien. */
  async confirm(token: string, reference: string | undefined) {
    const order = await this.orders.byToken(token);
    let failed = false;
    if (reference && order.status !== 'paid') {
      const list = await this.db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt));
      for (const code of new Set(list.map((p) => p.provider))) {
        const t = await this.check(code, reference);
        const payment = t && list.find((p) => p.ref === t.ref);
        // Une transaction d'une autre commande ne prouve rien ici.
        if (!payment) continue;
        await this.settle(payment, reference, t);
        failed = t.status === 'failed';
      }
    }
    return { ...(await this.orders.view(token)), failed };
  }

  /** Notification du prestataire. Le contenu n'est jamais cru : il est revérifié. */
  async callback(code: string, ref: string, signature: string, body: unknown) {
    const provider = this.providers.find((p) => p.code === code);
    const expected = Buffer.from(this.sign(ref));
    const given = Buffer.from(signature);
    if (
      !provider ||
      given.length !== expected.length ||
      !timingSafeEqual(given, expected)
    )
      throw new NotFoundException();
    const reference = provider.referenceFrom(body);
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(and(eq(payments.ref, ref), eq(payments.provider, code)))
      .orderBy(asc(payments.createdAt))
      .limit(1);
    if (!payment || !reference) throw new NotFoundException();
    // Notée avant la vérification : si le prestataire ne répond pas, on réessaiera.
    await this.db
      .update(payments)
      .set({ unverifiedReference: reference })
      .where(eq(payments.id, payment.id));
    await this.recheck(payment, reference);
    return { ok: true };
  }

  /** Toutes les minutes : libère les places périmées et reprend les vérifications en attente. */
  async catchUp() {
    await this.orders.releaseExpired();
    const waiting = await this.db
      .select()
      .from(payments)
      .where(
        and(
          isNotNull(payments.unverifiedReference),
          gt(payments.createdAt, new Date(Date.now() - 3 * DAY)),
        ),
      )
      .orderBy(asc(payments.createdAt))
      .limit(50);
    for (const p of waiting) await this.recheck(p, p.unverifiedReference!);
    await this.findLost(this.lookBack);
    this.lookBack = DAY / 12;
    // Reprend les e-mails qui ne sont pas partis.
    this.mails.deliver();
  }

  /** Paiements lancés sans nouvelles : on les cherche dans les dernières transactions. */
  private async findLost(since: number) {
    const open = await this.db
      .select()
      .from(payments)
      .where(
        and(
          inArray(payments.status, ['pending', 'failed']),
          gt(payments.createdAt, new Date(Date.now() - since)),
        ),
      )
      .orderBy(asc(payments.createdAt));
    for (const provider of this.providers) {
      const mine = open.filter((p) => p.provider === provider.code);
      if (!mine.length || !provider.recent) continue;
      for (const t of await provider.recent()) {
        const payment = mine.find((p) => p.ref === t.ref);
        if (payment) await this.settle(payment, t.reference, t);
      }
    }
  }

  private async recheck(payment: Payment, reference: string) {
    const t = await this.check(payment.provider, reference);
    if (!t || t.status === 'pending') return;
    if (t.ref === payment.ref) await this.settle(payment, reference, t);
    await this.db
      .update(payments)
      .set({ unverifiedReference: null })
      .where(
        and(
          eq(payments.id, payment.id),
          eq(payments.unverifiedReference, reference),
        ),
      );
  }

  private async check(code: string, reference: string) {
    const provider = this.providers.find((p) => p.code === code);
    try {
      return (await provider?.verify(reference)) ?? null;
    } catch (error) {
      this.log.warn(
        `Vérification impossible (${code}, ${reference}) : ${(error as Error).message}`,
      );
      return null;
    }
  }

  /** Enregistre le résultat vérifié. Peut être appelé plusieurs fois sans danger. */
  private async settle(known: Payment, reference: string, t: Transaction) {
    if (t.status === 'pending') return;
    await this.db.transaction(async (tx) => {
      const [payment] = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, known.id))
        .for('update');
      if (t.status === 'failed') {
        // Un échec n'annule pas un succès : l'acheteur a pu réessayer sur la même page.
        if (payment.status === 'pending')
          await tx
            .update(payments)
            .set({ status: 'failed' })
            .where(eq(payments.id, payment.id));
        return;
      }
      const [seen] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            eq(payments.provider, payment.provider),
            eq(payments.providerReference, reference),
          ),
        );
      if (seen) return;
      const exact = t.amountXof === payment.amountXof;
      if (!exact)
        this.log.error(
          `Montant inattendu pour ${payment.ref} : ${t.amountXof} au lieu de ${payment.amountXof}`,
        );
      const given = exact && (await this.orders.markPaid(tx, payment.orderId));
      const result = {
        status: given ? ('succeeded' as const) : ('refund_due' as const),
        providerReference: reference,
        confirmedAt: new Date(),
      };
      if (!given) this.log.error(`Remboursement à faire : ${payment.ref}`);
      if (payment.providerReference)
        // Deuxième paiement sur le même lien : une ligne à part, à rembourser.
        await tx.insert(payments).values({
          ...result,
          orderId: payment.orderId,
          provider: payment.provider,
          method: payment.method,
          ref: payment.ref,
          amountXof: t.amountXof,
        });
      else
        await tx
          .update(payments)
          .set({ ...result, amountXof: t.amountXof })
          .where(eq(payments.id, payment.id));
    });
    this.mails.deliver();
  }

  private sign(ref: string) {
    return createHmac('sha256', this.secret).update(ref).digest('hex');
  }

  // ---------- Remboursements ----------
  /** À faire, ou faits ; tout l'historique d'un événement si `event` est donné. */
  async refunds(f: { done?: boolean; event?: string }, limit = 200) {
    const where = and(
      eq(payments.status, f.done ? 'refunded' : 'refund_due'),
      f.event ? eq(orders.eventId, f.event) : undefined,
    );
    const [list, [totals]] = await Promise.all([
      this.db
        .select({
          id: payments.id,
          provider: payments.provider,
          method: payments.method,
          reference: payments.providerReference,
          amountXof: payments.amountXof,
          confirmedAt: payments.confirmedAt,
          refundedAt: payments.refundedAt,
          refundReference: payments.refundReference,
          phone: orders.phone,
          email: orders.email,
          eventId: events.id,
          event: events.title,
          /** Vrai : événement annulé. Faux : paiement arrivé trop tard, en double ou inexact. */
          cancelled: sql<boolean>`${events.status} = 'cancelled'`,
        })
        .from(payments)
        .innerJoin(orders, eq(orders.id, payments.orderId))
        .innerJoin(events, eq(events.id, orders.eventId))
        .where(where)
        .orderBy(
          f.done ? desc(payments.refundedAt) : asc(payments.confirmedAt),
          asc(payments.id),
        )
        .limit(limit),
      this.db
        .select({
          count: count(),
          xof: sum(payments.amountXof).mapWith(Number),
        })
        .from(payments)
        .innerJoin(orders, eq(orders.id, payments.orderId))
        .where(where),
    ]);
    return { list, count: totals.count, amountXof: totals.xof ?? 0 };
  }

  /** De quoi rembourser en une fois chez le prestataire. */
  async refundsFile(
    f: { done?: boolean; event?: string },
    format: 'xlsx' | 'csv' = 'xlsx',
  ) {
    const { list } = await this.refunds(f, 50_000);
    const iso = (d: Date | null) => d?.toISOString();
    const columns: Column<(typeof list)[number]>[] = [
      { title: 'Téléphone', width: 18, value: (r) => r.phone },
      { title: 'Montant', kind: 'xof', value: (r) => r.amountXof },
      {
        title: 'Moyen de paiement',
        width: 20,
        value: (r) => METHODS[r.method as Method] ?? r.method,
      },
      { title: 'E-mail', width: 30, value: (r) => r.email },
      { title: 'Événement', width: 34, value: (r) => r.event },
      {
        title: 'Raison',
        width: 28,
        value: (r) =>
          r.cancelled ? 'Événement annulé' : 'Paiement en trop ou en retard',
      },
      { title: 'Prestataire', width: 14, value: (r) => r.provider },
      { title: 'Référence', width: 26, value: (r) => r.reference },
      {
        title: 'Payé le',
        kind: 'date',
        width: 18,
        value: (r) => iso(r.confirmedAt),
      },
      {
        title: 'Remboursé le',
        kind: 'date',
        width: 18,
        value: (r) => iso(r.refundedAt),
      },
      {
        title: 'Référence du remboursement',
        width: 26,
        value: (r) => r.refundReference,
      },
    ];
    const name = f.done ? 'rembourses' : 'a-rembourser';
    return {
      name: `8tickets-${name}-${new Date().toISOString().slice(0, 10)}.${format}`,
      data:
        format === 'csv'
          ? toCsv(columns, list)
          : toXlsx('Remboursements', columns, list),
    };
  }

  /** Argent rendu chez le prestataire : on le note, avec sa référence si on l'a. */
  async markRefunded(user: CurrentUser, ids: string[], reference?: string) {
    const done = await this.db
      .update(payments)
      .set({
        status: 'refunded',
        refundedAt: new Date(),
        refundReference: reference || null,
      })
      .where(and(inArray(payments.id, ids), eq(payments.status, 'refund_due')))
      .returning();
    if (!done.length)
      throw new NotFoundException('Ces remboursements sont déjà marqués.');
    await this.noteRefunds(user, done, 'Remboursement marqué comme fait');
    return { done: done.length };
  }

  /** Marqué par erreur : il redevient à faire. */
  async undoRefund(user: CurrentUser, id: string) {
    const done = await this.db
      .update(payments)
      .set({ status: 'refund_due', refundedAt: null, refundReference: null })
      .where(and(eq(payments.id, id), eq(payments.status, 'refunded')))
      .returning();
    if (!done.length) throw new NotFoundException('Paiement introuvable.');
    await this.noteRefunds(user, done, 'Remboursement remis à faire');
    return { ok: true };
  }

  private async noteRefunds(
    user: CurrentUser,
    rows: Payment[],
    action: string,
  ) {
    const from = await this.db
      .select({
        id: orders.id,
        eventId: orders.eventId,
        org: events.organizationId,
      })
      .from(orders)
      .innerJoin(events, eq(events.id, orders.eventId))
      .where(
        inArray(
          orders.id,
          rows.map((r) => r.orderId),
        ),
      );
    for (const eventId of new Set(from.map((o) => o.eventId))) {
      const own = rows.filter(
        (r) => from.find((o) => o.id === r.orderId)!.eventId === eventId,
      );
      await this.audit.write(user, {
        topic: 'argent',
        action,
        eventId,
        organizationId: from.find((o) => o.eventId === eventId)!.org,
        changes: [
          {
            what: own.length > 1 ? `${own.length} clients` : '1 client',
            before: null,
            after: `${own
              .reduce((n, r) => n + r.amountXof, 0)
              .toLocaleString('fr-FR')
              .replace(/\s/g, '\u00a0')}\u00a0F`,
          },
        ],
      });
    }
  }
}

type Payment = typeof payments.$inferSelect;
