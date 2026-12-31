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
  isNull,
  sql,
  sum,
} from 'drizzle-orm';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { type Column, toCsv, toXlsx } from '../common/sheet.js';
import { CoversService } from '../events/covers.service.js';
import { DB, type Database } from '../db/db.module.js';
import {
  events,
  instalmentPlans,
  orders,
  paymentMethods,
  paymentProviders,
  payments,
  providerMethods,
  resales,
  claims,
  insurers,
  orderSeats,
  policies,
} from '../db/schema.js';
import { accountsOf, payClaims, unpayClaim } from '../insurance/insurance.js';
import {
  drop,
  keep,
  openPlan,
  prepare,
  quit,
  receive,
} from '../instalments/plans.js';
import type { Cause } from '../instalments/rules.js';
import type { InstalmentDto, PayDto } from '../orders/orders.dto.js';
import { backXof, OrdersService } from '../orders/orders.service.js';
import { TicketMailService } from '../orders/ticket-mail.service.js';
import {
  METHODS,
  PROVIDERS,
  type Method,
  type PaymentProvider,
  type Transaction,
} from './provider.js';

const DAY = 24 * 3600_000;
export const CAUSES: Record<Cause, string> = {
  cancelled: 'événement annulé',
  postponed: 'événement reporté',
  soldout: 'plus de places',
  late: 'date limite passée',
  quit: 'arrêté par le client',
};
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
    private readonly covers: CoversService,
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
    const codes = Object.keys(METHODS) as Method[];
    const place = (code: Method) =>
      routes.find((r) => r.method === code)?.position ?? codes.length;
    // `sort` garde l'ordre d'origine des moyens sans place choisie.
    codes.sort((a, b) => place(a) - place(b));
    // Avec les noms, ou les logos seuls : un mélange des deux ferait désordre.
    const showLabel = codes.some(
      (code) => routes.find((r) => r.method === code)?.showLabel ?? true,
    );
    const nameOf = (code: Method) =>
      routes.find((r) => r.method === code)?.label ?? METHODS[code];
    const methods = codes.map((code) => {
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
        name: nameOf(code),
        /** Nom d'origine, pour y revenir. */
        originalName: METHODS[code],
        logoFile: route?.logoFile ?? null,
        enabled,
        /** Choix du super admin ; null = automatique. */
        provider: chosen,
        /** Prestataire qui encaisse réellement ; null = moyen indisponible. */
        active: enabled
          ? ((chosen ? usable.find((p) => p.code === chosen) : usable[0])
              ?.code ?? null)
          : null,
        showLabel,
      };
    });
    const providers = known.map((p) => ({
      ...p,
      /** Les moyens de ce prestataire : coupés chez lui ou non, et encaissés par lui ou par un autre. */
      offers: p.methods.map((code) => ({
        code,
        name: nameOf(code),
        enabled: offered(p.code, code),
        active: methods.find((m) => m.code === code)?.active === p.code,
      })),
    }));
    return {
      providers,
      methods,
      showLabel,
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

  /** Sur la page de paiement : logo et nom, ou logos seuls, pour tous les moyens. */
  async setShowLabel(showLabel: boolean) {
    await this.db
      .insert(paymentMethods)
      .values(
        Object.keys(METHODS).map((method) => ({
          method,
          enabled: true,
          showLabel,
        })),
      )
      .onConflictDoUpdate({
        target: paymentMethods.method,
        set: { showLabel },
      });
    return this.settings();
  }

  /** L'ordre des moyens sur la page de paiement : la liste entière, dans l'ordre voulu. */
  async setOrder(codes: string[]) {
    const known = Object.keys(METHODS);
    if (codes.length !== known.length || known.some((c) => !codes.includes(c)))
      throw new BadRequestException('Donnez tous les moyens, une fois chacun.');
    await this.db
      .insert(paymentMethods)
      .values(
        codes.map((method, position) => ({ method, enabled: true, position })),
      )
      .onConflictDoUpdate({
        target: paymentMethods.method,
        set: { position: sql`excluded.position` },
      });
    return this.settings();
  }

  /** Le nom montré au client. Vide, ou identique à celui d'origine : on y revient. */
  async setName(method: string, name: string) {
    this.known(method);
    const label = name && name !== METHODS[method as Method] ? name : null;
    await this.db
      .insert(paymentMethods)
      .values({ method, enabled: true, label })
      .onConflictDoUpdate({ target: paymentMethods.method, set: { label } });
    return this.settings();
  }

  /** Le logo montré au client ; sans image, retour à celui d'origine. */
  async setLogo(method: string, image: Buffer | undefined, remove = false) {
    this.known(method);
    const logoFile = remove ? null : await this.covers.saveLogo(image);
    const [old] = await this.db
      .select({ file: paymentMethods.logoFile })
      .from(paymentMethods)
      .where(eq(paymentMethods.method, method));
    await this.db
      .insert(paymentMethods)
      .values({ method, enabled: true, logoFile })
      .onConflictDoUpdate({ target: paymentMethods.method, set: { logoFile } });
    if (old?.file) await this.covers.remove(old.file, this.covers.logos);
    return this.settings();
  }

  private known(method: string) {
    if (!Object.hasOwn(METHODS, method))
      throw new NotFoundException('Moyen de paiement inconnu.');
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
                logoFile: m.logoFile,
              },
            ]
          : [];
      }),
    };
  }

  // ---------- Paiement ----------
  async start(token: string, dto: PayDto) {
    const found = await this.orders.byToken(token);
    await this.orders.checkEmail(found, dto.email ?? found.email);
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
    const provider = await this.providerFor(dto);
    const order = await this.orders.startPayment(found.id, dto);
    return this.checkout(token, order, provider, dto);
  }

  /** Un versement : le premier fige les conditions, le dernier retient les places. */
  async startInstalment(token: string, dto: InstalmentDto) {
    const found = await this.orders.byToken(token);
    const provider = await this.providerFor(dto);
    if (found.status === 'plan') {
      await this.orders.releaseExpired();
      await prepare(this.db, found.id, dto.amountXof);
      // Un autre numéro peut payer ce versement : le remboursement suit le dernier donné.
      if (dto.phone)
        await this.db
          .update(orders)
          .set({ phone: dto.phone })
          .where(eq(orders.id, found.id));
      return this.checkout(token, found, provider, dto, dto.amountXof);
    }
    if (!(dto.email ?? found.email))
      throw new BadRequestException(
        'Entrez votre adresse e-mail : vous y suivrez vos versements.',
      );
    await openPlan(this.db, found.id, dto.amountXof);
    const order = await this.orders.startPayment(found.id, dto);
    return this.checkout(token, order, provider, dto, dto.amountXof);
  }

  /** Le client s'arrête : ses versements lui sont rendus selon les règles qu'il a acceptées. */
  async quitPlan(token: string) {
    await quit(this.db, token);
    return this.orders.view(token);
  }
  /** Événement reporté : le client garde ses versements pour la nouvelle date. */
  async keepPlan(token: string) {
    await keep(this.db, token);
    return this.orders.view(token);
  }

  private async providerFor(dto: PayDto) {
    const { methods } = await this.settings();
    const active = methods.find((m) => m.code === dto.method)?.active;
    const provider = this.providers.find((p) => p.code === active);
    if (!provider)
      throw new BadRequestException(
        'Ce moyen de paiement n’est pas disponible pour le moment.',
      );
    if (dto.method !== 'card' && !dto.phone)
      throw new BadRequestException('Entrez votre numéro Mobile Money.');
    return provider;
  }

  /** `instalmentXof` : le montant d'un versement ; sinon toute la commande. */
  private async checkout(
    token: string,
    order: typeof orders.$inferSelect,
    provider: PaymentProvider,
    dto: PayDto,
    instalmentXof?: number,
  ) {
    const amountXof = instalmentXof ?? order.totalXof;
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
        amountXof,
        instalment: instalmentXof !== undefined,
      })
      .returning();
    // Un code promo appliqué au même instant : le client ne paie jamais l'ancien prix.
    const [now] = await this.db
      .select({ totalXof: orders.totalXof })
      .from(orders)
      .where(eq(orders.id, order.id))
      .for('share');
    if (now.totalXof !== order.totalXof) {
      await this.db
        .update(payments)
        .set({ status: 'failed' })
        .where(eq(payments.id, payment.id));
      throw new ConflictException(PRICE);
    }
    try {
      const url = await provider.createCheckout({
        ref,
        amountXof,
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
    if (reference) {
      const all = await this.db
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(desc(payments.createdAt));
      // Billets déjà remis : seul un paiement de plus, sans nouvelles, reste à vérifier.
      const list =
        order.status === 'paid' || order.status === 'resale'
          ? all.filter((p) => p.status === 'pending')
          : all;
      for (const code of new Set(list.map((p) => p.provider))) {
        const t = await this.check(code, reference);
        const payment = t && list.find((p) => p.ref === t.ref);
        // Une transaction d'une autre commande ne prouve rien ici.
        if (!payment) continue;
        await this.settle(payment, reference, t);
        failed = t.status === 'failed';
      }
    }
    /** Ce paiement est enregistré, quelle qu'en soit la suite : l'attente est finie. */
    const recorded =
      !!reference &&
      !!(await this.db.$count(
        payments,
        and(
          eq(payments.orderId, order.id),
          eq(payments.providerReference, reference),
        ),
      ));
    return { ...(await this.orders.view(token)), failed, recorded };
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
      const give = () => this.orders.markPaid(tx, payment.orderId);
      const given =
        exact &&
        // Deuxième paiement sur le même lien : il est en trop, même pour un versement.
        !(payment.instalment && payment.providerReference) &&
        (payment.instalment
          ? await receive(tx, payment, give, (o) => this.orders.reclaim(tx, o))
          : await give());
      if (given && !payment.instalment) await drop(tx, payment.orderId);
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
          instalment: payment.instalment,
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
          amountXof: backXof,
          /** Somme payée, quand on n'en rend qu'une partie. */
          paidXof: payments.amountXof,
          /** Versement rendu : pourquoi le paiement en plusieurs fois s'est arrêté. */
          plan: sql<Cause | null>`case when ${payments.refundXof} is not null then ${instalmentPlans.closedAs} end`,
          confirmedAt: payments.confirmedAt,
          refundedAt: payments.refundedAt,
          refundReference: payments.refundReference,
          phone: orders.phone,
          email: orders.email,
          eventId: events.id,
          event: events.title,
          /** Vrai : événement annulé. Faux : paiement arrivé trop tard, en double ou inexact. */
          cancelled: sql<boolean>`${events.status} = 'cancelled'`,
          /** Vrai : billet revendu, l'argent est pour l'ancien propriétaire. */
          resale: sql<boolean>`false`,
          /** Remboursé par une assurance : son nom. */
          insurer: sql<string | null>`null`,
        })
        .from(payments)
        .innerJoin(orders, eq(orders.id, payments.orderId))
        .innerJoin(events, eq(events.id, orders.eventId))
        .leftJoin(instalmentPlans, eq(instalmentPlans.orderId, orders.id))
        .where(where)
        .orderBy(
          f.done ? desc(payments.refundedAt) : asc(payments.confirmedAt),
          asc(payments.id),
        )
        .limit(limit),
      this.db
        .select({
          count: count(),
          xof: sum(backXof).mapWith(Number),
        })
        .from(payments)
        .innerJoin(orders, eq(orders.id, payments.orderId))
        .where(where),
    ]);
    const [sold, insured] = await Promise.all([
      this.resold(f, limit),
      this.insured(f, limit),
    ]);
    const date = (r: { refundedAt: Date | null; confirmedAt: Date | null }) =>
      ((f.done && r.refundedAt) || r.confirmedAt)?.getTime() ?? 0;
    return {
      list: [
        ...[...list, ...sold.list].map((r) => ({ ...r, missingXof: 0 })),
        ...insured.list,
      ]
        .sort((a, b) => (f.done ? date(b) - date(a) : date(a) - date(b)))
        .slice(0, limit),
      count: totals.count + sold.count + insured.count,
      amountXof: (totals.xof ?? 0) + sold.xof + insured.xof,
    };
  }

  /** Billets revendus : ce qui revient à l'ancien propriétaire, à côté des autres remboursements. */
  private async resold(f: { done?: boolean; event?: string }, limit: number) {
    const where = and(
      eq(resales.status, 'sold'),
      // Remis en vente par l'assurance : l'argent est pour elle, pas pour le client.
      isNull(resales.claimId),
      gt(resales.backXof, 0),
      f.done ? isNotNull(resales.refundedAt) : isNull(resales.refundedAt),
      f.event ? eq(resales.eventId, f.event) : undefined,
    );
    // Le vendeur est payé là où il avait payé.
    const paid = this.db
      .selectDistinctOn([payments.orderId])
      .from(payments)
      .where(isNotNull(payments.confirmedAt))
      .orderBy(payments.orderId, desc(payments.confirmedAt))
      .as('paid');
    const [list, [totals]] = await Promise.all([
      this.db
        .select({
          id: resales.id,
          provider: sql<string>`coalesce(${paid.provider}, '')`,
          method: sql<string>`coalesce(${paid.method}, '')`,
          reference: paid.providerReference,
          amountXof: resales.backXof,
          paidXof: resales.priceXof,
          plan: sql<Cause | null>`null`,
          confirmedAt: resales.soldAt,
          refundedAt: resales.refundedAt,
          refundReference: resales.refundReference,
          phone: orders.phone,
          email: orders.email,
          eventId: events.id,
          event: events.title,
          cancelled: sql<boolean>`false`,
          resale: sql<boolean>`true`,
          insurer: sql<string | null>`null`,
        })
        .from(resales)
        .innerJoin(orders, eq(orders.id, resales.orderId))
        .innerJoin(events, eq(events.id, resales.eventId))
        .leftJoin(paid, eq(paid.orderId, resales.orderId))
        .where(where)
        .orderBy(f.done ? desc(resales.refundedAt) : asc(resales.soldAt))
        .limit(limit),
      this.db
        .select({ count: count(), xof: sum(resales.backXof).mapWith(Number) })
        .from(resales)
        .where(where),
    ]);
    return { list, count: totals.count, xof: totals.xof ?? 0 };
  }

  /** Billets remboursés par une assurance, avec l'argent gardé pour elle. */
  private async insured(f: { done?: boolean; event?: string }, limit: number) {
    const paid = this.db
      .selectDistinctOn([payments.orderId])
      .from(payments)
      .where(isNotNull(payments.confirmedAt))
      .orderBy(payments.orderId, desc(payments.confirmedAt))
      .as('paid');
    // Toutes les demandes à payer, même hors filtre : l'argent de la compagnie sert dans l'ordre.
    const rows = await this.db
      .select({
        id: claims.id,
        provider: sql<string>`coalesce(${paid.provider}, '')`,
        method: sql<string>`coalesce(${paid.method}, '')`,
        reference: paid.providerReference,
        amountXof: policies.priceXof,
        paidXof: policies.priceXof,
        plan: sql<Cause | null>`null`,
        confirmedAt: claims.changedAt,
        refundedAt: claims.refundedAt,
        refundReference: claims.refundReference,
        phone: orders.phone,
        email: orders.email,
        eventId: events.id,
        event: events.title,
        cancelled: sql<boolean>`false`,
        resale: sql<boolean>`false`,
        insurer: sql<string | null>`${insurers.name}`,
        insurerId: insurers.id,
      })
      .from(claims)
      .innerJoin(policies, eq(policies.id, claims.policyId))
      .innerJoin(insurers, eq(insurers.id, policies.insurerId))
      .innerJoin(orderSeats, eq(orderSeats.id, policies.seatId))
      .innerJoin(orders, eq(orders.id, policies.orderId))
      .innerJoin(events, eq(events.id, orders.eventId))
      .leftJoin(paid, eq(paid.orderId, orders.id))
      .where(
        and(
          eq(claims.status, 'accepted'),
          f.done ? isNotNull(claims.refundedAt) : isNull(claims.refundedAt),
        ),
      )
      .orderBy(f.done ? desc(claims.refundedAt) : asc(claims.changedAt));
    const kept = new Map(
      f.done
        ? []
        : (await accountsOf(this.db)).map((a) => [a.id, a.keptXof] as const),
    );
    const list = rows
      .map(({ insurerId, ...r }) => {
        const left = (kept.get(insurerId) ?? 0) - r.amountXof;
        kept.set(insurerId, left);
        /** Ce que la compagnie doit d'abord envoyer. */
        return { ...r, missingXof: f.done ? 0 : Math.max(0, -left) };
      })
      .filter((r) => !f.event || r.eventId === f.event);
    return {
      list: list.slice(0, limit),
      count: list.length,
      xof: list.reduce((n, r) => n + r.amountXof, 0),
    };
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
          r.plan
            ? `Versements : ${CAUSES[r.plan]}`
            : r.insurer
              ? `Remboursé par ${r.insurer}`
              : r.resale
                ? 'Billet revendu'
                : r.cancelled
                  ? 'Événement annulé'
                  : 'Paiement en trop ou en retard',
      },
      { title: 'Somme payée', kind: 'xof', value: (r) => r.paidXof },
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
    const how = { refundedAt: new Date(), refundReference: reference || null };
    // D'abord l'assurance : si l'argent manque, rien n'est marqué.
    const insured = await this.db.transaction((tx) => payClaims(tx, ids, how));
    const done: Refunded[] = [
      ...insured,
      ...(await this.db
        .update(payments)
        .set({ status: 'refunded', ...how })
        .where(
          and(inArray(payments.id, ids), eq(payments.status, 'refund_due')),
        )
        .returning()),
      ...(await this.db
        .update(resales)
        .set(how)
        .where(
          and(
            inArray(resales.id, ids),
            eq(resales.status, 'sold'),
            isNull(resales.claimId),
            isNull(resales.refundedAt),
          ),
        )
        .returning({ orderId: resales.orderId, amountXof: resales.backXof })),
    ];
    if (!done.length)
      throw new NotFoundException('Ces remboursements sont déjà marqués.');
    await this.noteRefunds(user, done, 'Remboursement marqué comme fait');
    return { done: done.length };
  }

  /** Marqué par erreur : il redevient à faire. */
  async undoRefund(user: CurrentUser, id: string) {
    const none = { refundedAt: null, refundReference: null };
    let done: Refunded[] = await this.db
      .update(payments)
      .set({ status: 'refund_due', ...none })
      .where(and(eq(payments.id, id), eq(payments.status, 'refunded')))
      .returning();
    if (!done.length)
      done = await this.db
        .update(resales)
        .set(none)
        .where(and(eq(resales.id, id), isNotNull(resales.refundedAt)))
        .returning({ orderId: resales.orderId, amountXof: resales.backXof });
    if (!done.length) done = await unpayClaim(this.db, id);
    if (!done.length) throw new NotFoundException('Paiement introuvable.');
    await this.noteRefunds(user, done, 'Remboursement remis à faire');
    return { ok: true };
  }

  private async noteRefunds(
    user: CurrentUser,
    rows: Refunded[],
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
              .reduce((n, r) => n + (r.refundXof ?? r.amountXof), 0)
              .toLocaleString('fr-FR')
              .replace(/\s/g, '\u00a0')}\u00a0F`,
          },
        ],
      });
    }
  }
}

type Payment = typeof payments.$inferSelect;
/** Un paiement rendu, ou la part d'un vendeur en revente. */
type Refunded = Pick<Payment, 'orderId' | 'amountXof'> & {
  refundXof?: number | null;
};
