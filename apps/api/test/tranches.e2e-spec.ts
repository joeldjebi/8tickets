import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import request from 'supertest';
import * as schema from '../src/db/schema.js';
import {
  capacities,
  COLORS,
  STANDARD_PLAN,
  standardZones,
} from '../src/halls/plan.js';
import { PlanMail } from '../src/mail/mails-gestion.js';
import { TicketsMail } from '../src/mail/mails.js';
import { InstalmentsService } from '../src/instalments/instalments.service.js';
import { DEFAULT_RULES } from '../src/instalments/rules.js';

process.loadEnvFile('.env');
const ORIGIN = 'https://site.test';
const PASSWORD = 'mot-de-passe-test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_tranches_test');
if (!NAME.endsWith('_tranches_test')) throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const {
  events,
  instalmentPlans,
  orders,
  orderSeats,
  organizations,
  payments,
  ticketTypes,
  users,
  venues,
} = schema;

let app: NestExpressApplication;
let pool: pg.Pool;
let db: ReturnType<typeof drizzle>;
let storage: string;
const boite = new InMemoryMailTransport();

beforeAll(async () => {
  const root = new pg.Client({
    connectionString: Object.assign(new URL(base), {
      pathname: '/postgres',
    }).toString(),
  });
  await root.connect();
  await root.query(`drop database if exists ${NAME} with (force)`);
  await root.query(`create database ${NAME}`);
  await root.end();
  pool = new pg.Pool({ connectionString: base.toString() });
  db = drizzle(pool);
  await migrate(db, { migrationsFolder: './drizzle' });
  await db.insert(schema.settings).values([
    { key: 'email_required', enabled: false },
    { key: 'ticket_security', enabled: false },
  ]);
  await db
    .insert(schema.paymentProviders)
    .values({ code: 'simulator', enabled: true });
  storage = await mkdtemp(join(tmpdir(), '8tickets-'));
  await mkdir(join(storage, 'covers'));
  await sharp({
    create: { width: 80, height: 80, channels: 3, background: '#0b5c6b' },
  })
    .webp()
    .toFile(join(storage, 'covers/x.webp'));
  Object.assign(process.env, {
    DATABASE_URL: base.toString(),
    STORAGE_DIR: storage,
    WEB_ORIGIN: ORIGIN,
    PAYMENT_SIMULATOR: 'true',
    ORDER_FEE_XOF: '500',
    PARTNER_KEY_SECRET: 'ab'.repeat(32),
    FINEOPAY_API_KEY: '',
    FINEOPAY_BUSINESS_CODE: '',
  });
  const { AppModule } = await import('../src/app.module.js');
  const { setup } = await import('../src/setup.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailTransport)
    .useValue(boite)
    .compile();
  app = mod.createNestApplication<NestExpressApplication>();
  setup(app);
  await app.init();
  const [house] = await db
    .insert(organizations)
    .values({ name: '8Tickets' })
    .returning();
  await person('patron@x.test', house.id, 'owner', 'super_admin');
}, 30_000);
afterAll(async () => {
  await app?.close();
  await pool?.end();
  if (storage) await rm(storage, { recursive: true });
});

type Access = schema.Access;
async function person(
  email: string,
  organizationId: string | null,
  access: Access = 'owner',
  role: 'organizer' | 'admin' | 'super_admin' = 'organizer',
) {
  await db.insert(users).values({
    email,
    name: email.split('@')[0],
    organizationId,
    access,
    role,
    passwordHash: await argon2.hash(PASSWORD, {
      timeCost: 2,
      memoryCost: 1024,
    }),
  });
  return login(email);
}
let ip = 0;
/** Un navigateur : son cookie est « Secure », il se renvoie à la main. */
function browser(cookie = '') {
  const go =
    (method: 'get' | 'post' | 'put' | 'delete') =>
    (path: string, body?: object) => {
      const r = request(app.getHttpServer())
        [method](`/api${path}`)
        .set('Origin', ORIGIN)
        .set('X-Forwarded-For', `10.1.${ip >> 8}.${ip++ & 255}`)
        .set('Cookie', cookie);
      return body ? r.send(body) : r;
    };
  return {
    get: go('get'),
    post: (p: string, b: object = {}) => go('post')(p, b),
    put: go('put'),
    del: go('delete'),
  };
}
const cookieOf = (res: request.Response) =>
  res.headers['set-cookie'][0].split(';')[0];
const login = async (email: string, password = PASSWORD) =>
  browser(
    cookieOf(
      await browser().post('/auth/login', { email, password }).expect(200),
    ),
  );
async function until<T>(read: () => T | undefined | Promise<T | undefined>) {
  for (let i = 0; i < 100; i++) {
    const v = await read();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('Toujours rien.');
}
const mail = (kind: unknown, to: string, n = 1) =>
  until(() => {
    const list = boite.mails.filter(
      (m) => m.mail === kind && m.to[0].address === to,
    );
    return list.length >= n ? list.at(-1) : undefined;
  });

let n = 0;
async function show(organizationId: string, over = {}) {
  const slug = `soiree-${++n}`;
  const [venue] = await db
    .insert(venues)
    .values({
      name: slug,
      commune: 'Cocody',
      plan: STANDARD_PLAN,
      confirmed: true,
    })
    .returning();
  const zones = standardZones(2);
  const [event] = await db
    .insert(events)
    .values({
      organizationId,
      venueId: venue.id,
      plan: STANDARD_PLAN,
      zones,
      slug,
      title: slug,
      category: 'Concert',
      description: 'Une soirée.',
      startsAt: new Date('2099-01-01T20:00Z'),
      doorsAt: new Date('2099-01-01T19:00Z'),
      coverFile: 'x.webp',
      coverWidth: 80,
      coverHeight: 80,
      status: 'published',
      commissionBp: 1000,
      ...over,
    })
    .returning();
  const room = capacities(STANDARD_PLAN, zones, 2);
  await db.insert(ticketTypes).values(
    [10000, 0].map((priceXof, position) => ({
      eventId: event.id,
      position,
      name: ['VIP', 'Invité'][position],
      priceXof,
      color: COLORS[position],
      capacity: room[position],
    })),
  );
  return event;
}
const site = browser();

type Mode = 'free' | 'reserved';
const RULES = { ...DEFAULT_RULES, allowed: true, feePercent: 2 };
const DAY = 86_400_000;
let sa: ReturnType<typeof browser>;
let watch: () => Promise<void>;
beforeAll(async () => {
  sa = await login('patron@x.test');
  await sa.put('/admin/instalments/rules', RULES).expect(200);
  watch = () => app.get(InstalmentsService).run();
});

/** Un organisateur et son événement ; le billet VIP coûte 10 000 F, plus 500 F de frais. */
async function soiree(mode: Mode | null, over = {}) {
  const [org] = await db
    .insert(organizations)
    .values({ name: `structure-${n}` })
    .returning();
  const event = await show(org.id, {
    startsAt: new Date(Date.now() + 60 * DAY),
    doorsAt: new Date(Date.now() + 60 * DAY - 3_600_000),
    ...over,
  });
  if (mode)
    await db
      .update(ticketTypes)
      .set({ instalments: mode })
      .where(eq(ticketTypes.eventId, event.id));
  return { org: org.id, event };
}
const reserve = async (slug: string, seats: string[]) =>
  (await site.post('/orders', { event: slug, seats }).expect(201)).body;
const view = async (token: string) =>
  (await site.get(`/orders/${token}`).expect(200)).body;
let who = 0;
const start = (token: string, amountXof: number, email = `c${++who}@x.test`) =>
  site.post(`/orders/${token}/instalments`, {
    method: 'wave',
    phone: '07 00 00 00 01',
    email,
    amountXof,
  });
/** La page de paiement du simulateur dit oui ; renvoie ce que voit le client. */
async function settle(url: string) {
  const ref = new URL(url).searchParams.get('ref');
  const { body } = await site
    .post(`/payments/simulator/${ref}`, { status: 'success' })
    .expect(200);
  const back = new URL(body.url, ORIGIN);
  const { body: seen } = await site
    .post(`/orders/${back.pathname.split('/')[2]}/confirm`, {
      reference: back.searchParams.get('reference'),
    })
    .expect(200);
  return seen;
}
const pay = async (token: string, amountXof: number, email?: string) =>
  settle((await start(token, amountXof, email).expect(200)).body.url);
/** Commande avec un premier versement payé. */
async function plan(slug: string, seats: string[], amount = 3150) {
  const { token } = await reserve(slug, seats);
  const email = `c${++who}@x.test`;
  await pay(token, amount, email);
  return { token: token as string, email };
}
const orderOf = async (token: string) =>
  (await db.select().from(orders).where(eq(orders.token, token)))[0];
const dues = async (token: string) =>
  (
    await db
      .select()
      .from(payments)
      .where(eq(payments.orderId, (await orderOf(token)).id))
  )
    .filter((p) => p.status === 'refund_due')
    .map((p) => p.refundXof ?? p.amountXof)
    .sort((a, b) => a - b);
const setPlan = async (token: string, set: object) =>
  db
    .update(instalmentPlans)
    .set(set)
    .where(eq(instalmentPlans.orderId, (await orderOf(token)).id));
const taken = async (slug: string) =>
  (await site.get(`/events/${slug}/seats`).expect(200)).body.taken as string[];
/** Occupe toutes les places VIP, sauf `left`. */
async function fill(
  event: { id: string; plan: any; zones: any },
  left: number,
) {
  const { onSale } = await import('../src/halls/plan.js');
  const busy = new Set(
    (await db.select().from(orderSeats).where(eq(orderSeats.eventId, event.id)))
      .filter((s) => s.active)
      .map((s) => s.seat),
  );
  const free = [...onSale(event.plan, event.zones)]
    .filter(([id, i]) => i === 0 && !busy.has(id))
    .map(([id]) => id);
  const sell = free.slice(0, free.length - left);
  const [order] = await db
    .insert(orders)
    .values({
      token: `plein-${++who}`,
      eventId: event.id,
      feeXof: 0,
      totalXof: 0,
      status: 'paid',
      expiresAt: new Date(),
      paidAt: new Date(),
    })
    .returning();
  for (let i = 0; i < sell.length; i += 1000)
    await db.insert(orderSeats).values(
      sell.slice(i, i + 1000).map((seat) => ({
        orderId: order.id,
        eventId: event.id,
        seat,
        category: 'VIP',
        priceXof: 0,
        code: `${order.token}-${seat}`,
      })),
    );
  return order;
}

test('premier versement : arrondi aux 5 F, sans jamais tout prendre', async () => {
  const { firstOf } = await import('../src/instalments/rules.js');
  const r = { ...RULES, firstPercent: 1, minPaymentXof: 1 } as any;
  expect(firstOf(r, 5)).toBe(1);
  expect(firstOf(r, 10)).toBe(5);
  expect(firstOf(r, 100_000)).toBe(1000);
  expect(firstOf({ ...r, firstPercent: 30 }, 10_010)).toBe(3005);
  expect(firstOf({ ...r, firstPercent: 100 }, 5000)).toBe(5000);
});

test('proposé seulement si le SA et l’organisateur le permettent, et au bon prix', async () => {
  const off = await soiree(null);
  expect((await reserve(off.event.slug, ['A1-1'])).offer).toBeNull();
  const { event } = await soiree('free');
  const order = await reserve(event.slug, ['A1-1']);
  expect(order.offer).toMatchObject({
    mode: 'free',
    firstXof: 3150,
    maxPayments: 4,
    feePercent: 2,
    refunds: {
      cancelled: { percent: 100, minusFees: false },
      late: { percent: 100, minusFees: true },
    },
  });
  const days =
    (event.startsAt.getTime() - new Date(order.offer.deadline).getTime()) / DAY;
  expect(days).toBe(7);
  // Trop près de la date, ou interdit pour cet événement.
  const near = await soiree('free', {
    startsAt: new Date(Date.now() + 9 * DAY),
    doorsAt: new Date(Date.now() + 9 * DAY - 3_600_000),
  });
  expect((await reserve(near.event.slug, ['A1-1'])).offer).toBeNull();
  await sa
    .put(`/admin/events/${event.id}/instalments`, {
      rules: { ...RULES, minPriceXof: 20_000 },
    })
    .expect(200);
  expect((await reserve(event.slug, ['A1-2'])).offer).toBeNull();
  await start((await reserve(event.slug, ['A1-3'])).token, 3150).expect(409);
  // Trop peu, sans e-mail.
  await sa
    .put(`/admin/events/${event.id}/instalments`, { rules: null })
    .expect(200);
  const { token } = await reserve(event.slug, ['A1-4']);
  await start(token, 3000).expect(400);
  await site
    .post(`/orders/${token}/instalments`, {
      method: 'wave',
      phone: '0700000001',
      amountXof: 3150,
    })
    .expect(400);
});

test('sans réservation : la place reste en vente, le dernier versement donne le billet', async () => {
  const { event, org } = await soiree('free');
  const { token, email } = await plan(event.slug, ['A1-1']);
  let seen = await view(token);
  expect(seen.status).toBe('plan');
  expect(seen.plan).toMatchObject({
    paidXof: 3150,
    leftXof: 7350,
    paymentsLeft: 3,
    leastXof: 1000,
    quitXof: 3087,
  });
  expect(seen.plan.stock[0].left).toBeGreaterThan(0);
  expect(seen.seats[0].code).toBeUndefined();
  expect(await taken(event.slug)).not.toContain('A1-1');
  // L'argent n'est ni une vente, ni dû à l'organisateur.
  const due = async () =>
    (await sa.get(`/admin/payouts?org=${org}`).expect(200)).body.totals.dueXof;
  expect(await due()).toBe(0);
  await watch();
  expect((await mail(PlanMail, email))!.subject).toMatch(/Versement reçu/);

  await start(token, 500).expect(400);
  await start(token, 6900).expect(400); // Il resterait 450 F.
  await start(token, 9000).expect(400);
  await pay(token, 1000);
  await pay(token, 1000);
  // Quatrième et dernier : tout le reste.
  await start(token, 2000).expect(400);
  // Sa place a été vendue entre-temps : il voit la nouvelle avant de payer.
  await reserve(event.slug, ['A1-1']);
  const { body: moved } = await start(token, 5350).expect(409);
  expect(moved.message).toMatch(/places ont changé/);
  seen = await view(token);
  expect(seen.seats[0].id).not.toBe('A1-1');
  expect(seen.plan.holdUntil).toBeTruthy();
  expect(await taken(event.slug)).toContain(seen.seats[0].id);
  const done = await pay(token, 5350);
  expect(done.status).toBe('paid');
  expect(done.seats[0].code).toMatch(/^8T/);
  await mail(TicketsMail, email);
  // Commission de 10 % sur le billet, une fois le billet remis.
  expect(await due()).toBe(9000);
  await start(token, 1000).expect(409);
});

test('avec réservation : place gardée jusqu’à la date limite, dans la part permise', async () => {
  const { event } = await soiree('reserved');
  const { token, email } = await plan(event.slug, ['A1-1']);
  expect(await taken(event.slug)).toContain('A1-1');
  await site
    .post('/orders', { event: event.slug, seats: ['A1-1'] })
    .expect(409);
  // Part gardée épuisée : le suivant ne se voit plus proposer la réservation.
  const [vip] = await db
    .select()
    .from(ticketTypes)
    .where(eq(ticketTypes.eventId, event.id))
    .orderBy(ticketTypes.position);
  await sa
    .put(`/admin/events/${event.id}/instalments`, {
      rules: {
        ...RULES,
        reservePercent: Math.ceil(10000 / vip.capacity) / 100,
      },
    })
    .expect(200);
  expect((await reserve(event.slug, ['A1-2'])).offer).toBeNull();
  await start(token, 1000).expect(200);
  // La date limite passe : rendu moins 2 % de frais, place remise en vente.
  await db
    .update(orders)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(orders.token, token));
  await watch();
  const seen = await view(token);
  expect(seen).toMatchObject({
    status: 'refund',
    refund: { amountXof: 3087, done: false },
    plan: { closedAs: 'late' },
  });
  expect(await taken(event.slug)).not.toContain('A1-1');
  expect((await mail(PlanMail, email))!.html).toContain('3\u00a0087');
  const { body: refunds } = await sa
    .get(`/admin/payments/refunds?event=${event.id}`)
    .expect(200);
  expect(refunds).toMatchObject({ count: 1, amountXof: 3087 });
  expect(refunds.list[0]).toMatchObject({
    amountXof: 3087,
    paidXof: 3150,
    plan: 'late',
  });
});

test('complet avant la fin : tout est rendu et plus aucun versement ne passe', async () => {
  const { event } = await soiree('free');
  const { token, email } = await plan(event.slug, ['A1-1', 'A1-2'], 6500);
  // Un versement déjà lancé quand les derniers billets partent.
  const { body: late } = await start(token, 2000).expect(200);
  await fill(event, 1);
  await watch();
  expect(await view(token)).toMatchObject({
    status: 'refund',
    refund: { amountXof: 6500 },
    plan: { closedAs: 'soldout' },
  });
  expect((await mail(PlanMail, email))!.subject).toMatch(/^Complet/);
  await start(token, 2000).expect(409);
  await settle(late.url);
  expect(await dues(token)).toEqual([2000, 6500]);
});

test('le dernier versement arrive après la dernière place : rien n’est gardé', async () => {
  const { event } = await soiree('free');
  const { token } = await plan(event.slug, ['A1-1']);
  const { body } = await start(token, 7350).expect(200);
  // Il traîne sur la page de paiement : sa place est rendue, puis tout se vend.
  await setPlan(token, { holdUntil: new Date(Date.now() - 1000) });
  await watch();
  expect(await taken(event.slug)).not.toContain('A1-1');
  await fill(event, 0);
  const seen = await settle(body.url);
  expect(seen.status).toBe('refund');
  expect(await dues(token)).toEqual([3150, 7350]);
});

test('annulé : tout est rendu, les frais vont à l’organisateur', async () => {
  const { event, org } = await soiree('reserved');
  const { token, email } = await plan(event.slug, ['A1-1'], 5000);
  const { body } = await sa
    .post(`/admin/events/${event.id}/cancel`, { reason: 'Artiste malade.' })
    .expect(200);
  expect(body).toMatchObject({ orders: 1, refundCount: 1, refundXof: 5000 });
  expect(await dues(token)).toEqual([5000]);
  await watch();
  expect((await mail(PlanMail, email))!.html).toContain('Artiste malade.');
  const { body: due } = await sa.get(`/admin/payouts?org=${org}`).expect(200);
  expect(due.totals.dueXof).toBe(-100);
});

test('reporté : garder pour la nouvelle date, ou être remboursé en entier', async () => {
  const { event } = await soiree('reserved');
  const [a, b, c] = [
    await plan(event.slug, ['A1-1']),
    await plan(event.slug, ['A1-2']),
    await plan(event.slug, ['A1-3']),
  ];
  const move = (days: number, hours = 0) =>
    sa
      .post(`/admin/events/${event.id}/move`, {
        startsAt: new Date(
          event.startsAt.getTime() + days * DAY + hours * 3_600_000,
        ).toISOString(),
        doorsAt: new Date(
          event.doorsAt.getTime() + days * DAY + hours * 3_600_000,
        ).toISOString(),
      })
      .expect(200);
  await move(30);
  await watch();
  expect((await mail(PlanMail, a.email))!.html).toContain(
    'garder vos versements',
  );
  const seen = await view(a.token);
  expect(seen.plan).toMatchObject({ postponed: true, quitXof: 3150 });
  expect(new Date(seen.plan.deadline).getTime()).toBe(
    event.startsAt.getTime() + 23 * DAY,
  );
  await site.post(`/orders/${a.token}/instalments/quit`).expect(200);
  expect(await dues(a.token)).toEqual([3150]);
  await site.post(`/orders/${b.token}/instalments/keep`).expect(200);
  await site.post(`/orders/${b.token}/instalments/quit`).expect(200);
  // Il avait gardé : ce sont les règles d'un arrêt volontaire.
  expect(await dues(b.token)).toEqual([3087]);
  await site.post(`/orders/${b.token}/instalments/quit`).expect(409);
  // Sans réponse à la date limite : rendu comme un report.
  await db
    .update(orders)
    .set({ expiresAt: new Date(0) })
    .where(eq(orders.token, c.token));
  await watch();
  expect(await dues(c.token)).toEqual([3150]);
});

test('alertes tous les 5 %, une par jour, tout de suite sous 10 %, et rappels', async () => {
  const { event } = await soiree('free');
  const { token, email } = await plan(event.slug, ['A1-1']);
  await watch();
  const mails = () =>
    boite.mails
      .filter((m) => m.mail === PlanMail && m.to[0].address === email)
      .map((m) => m.subject as string);
  expect(mails()).toHaveLength(1);
  const [vip] = await db
    .select()
    .from(ticketTypes)
    .where(eq(ticketTypes.eventId, event.id))
    .orderBy(ticketTypes.position);
  const at = (percent: number) => Math.floor((vip.capacity * percent) / 100);
  await fill(event, at(60));
  await watch();
  expect(mails()).toHaveLength(1);
  await fill(event, at(43));
  await watch();
  await watch();
  expect(mails().slice(1)).toEqual([
    expect.stringMatching(/^Les billets partent/),
  ]);
  // Même jour : on attend, sauf urgence.
  await fill(event, at(30));
  await watch();
  expect(mails()).toHaveLength(2);
  await setPlan(token, { stockToldAt: new Date(Date.now() - 2 * DAY) });
  await watch();
  expect(mails()).toHaveLength(3);
  await fill(event, at(9));
  await watch();
  expect(mails().at(-1)).toMatch(/^Derniers billets/);
  // Rappels : le plus proche seulement, une fois chacun.
  const left = async (days: number) => {
    await setPlan(token, { deadline: new Date(Date.now() + days * DAY) });
    await watch();
    await watch();
  };
  await left(2.5);
  expect(mails()).toHaveLength(5);
  expect(mails().at(-1)).toMatch(/^Plus que 3 jours/);
  await left(0.5);
  expect(mails()).toHaveLength(6);
  expect(mails().at(-1)).toMatch(/^Plus que 1 jour /);
});

test('deux versements qui se croisent, et payer en une fois après un versement', async () => {
  const { event } = await soiree('reserved');
  const { token } = await plan(event.slug, ['A1-1']);
  const { body: one } = await start(token, 7350).expect(200);
  const { body: two } = await start(token, 7350).expect(200);
  expect((await settle(one.url)).status).toBe('paid');
  await settle(two.url);
  expect(await dues(token)).toEqual([7350]);

  const { token: both } = await reserve(event.slug, ['A1-5']);
  const { body: part } = await start(both, 3150).expect(200);
  const { body: whole } = await site
    .post(`/orders/${both}/pay`, { method: 'wave', phone: '0700000001' })
    .expect(200);
  await settle(part.url);
  expect((await settle(whole.url)).status).toBe('paid');
  expect(await dues(both)).toEqual([3150]);
  const rows = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, (await orderOf(both)).id));
  expect(rows).toHaveLength(2);
});

test('toutes les parts rendues se règlent, même zéro ; les conditions acceptées ne bougent plus', async () => {
  const { event } = await soiree('reserved');
  const rule = (percent: number, fees: string) => ({ percent, fees });
  const own = {
    ...RULES,
    refunds: {
      cancelled: rule(50, 'platform'),
      postponed: rule(80, 'client'),
      soldout: rule(100, 'platform'),
      late: rule(0, 'client'),
      quit: rule(90, 'platform'),
    },
  };
  await sa
    .put(`/admin/events/${event.id}/instalments`, { rules: own })
    .expect(200);
  const a = await plan(event.slug, ['A1-1'], 4000);
  const b = await plan(event.slug, ['A1-2'], 4000);
  const c = await plan(event.slug, ['A1-3'], 4000);
  await sa
    .put(`/admin/events/${event.id}/instalments`, { rules: null })
    .expect(200);
  await site.post(`/orders/${a.token}/instalments/quit`).expect(200);
  expect(await dues(a.token)).toEqual([3600]);
  await db
    .update(orders)
    .set({ expiresAt: new Date(0) })
    .where(eq(orders.token, b.token));
  await watch();
  expect(await dues(b.token)).toEqual([]);
  expect((await view(b.token)).status).toBe('expired');
  await sa
    .post(`/admin/events/${event.id}/cancel`, { reason: 'Salle fermée.' })
    .expect(200);
  // L'annulation ne rend pas ce que les règles ont déjà gardé.
  expect(await dues(b.token)).toEqual([]);
  expect(await dues(c.token)).toEqual([2000]);
});

test('droits : l’organisateur choisit ses catégories, sans voir les coordonnées', async () => {
  const { event, org } = await soiree(null);
  const other = await soiree(null);
  const boss = await person(`chef${n}@x.test`, org);
  const url = `/organizer/events/${event.id}/instalments`;
  const { body } = await boss.get(url).expect(200);
  expect(body.categories.map((c: any) => c.possible)).toEqual([true, false]);
  await boss.put(url, { modes: { Invité: 'free' } }).expect(400);
  await boss.put(url, { modes: { VIP: 'autre' } }).expect(400);
  await boss.put(url, { modes: { VIP: 'reserved' } }).expect(200);
  await boss
    .put(`/organizer/events/${other.event.id}/instalments`, {
      modes: { VIP: 'free' },
    })
    .expect(404);
  await boss
    .put(`/admin/events/${event.id}/instalments`, { rules: null })
    .expect(403);
  await boss.put('/admin/instalments/rules', RULES).expect(403);
  const { email } = await plan(event.slug, ['A1-1']);
  const { body: seen } = await boss.get(url).expect(200);
  expect(seen.totals).toMatchObject({
    running: 1,
    heldXof: 3150,
    leftXof: 7350,
  });
  expect(JSON.stringify(seen)).not.toContain(email);
  expect(JSON.stringify(seen)).not.toContain('0700000001');
  const { body: all } = await sa.get('/admin/instalments').expect(200);
  expect(JSON.stringify(all)).toContain(email);
  // Des versements en cours empêchent de retirer l'événement.
  await sa
    .post(`/admin/events/${event.id}/reject`, { reason: 'Trop tard.' })
    .expect(409);
  // Interdit par le SA : l'organisateur ne peut plus l'ouvrir.
  await sa
    .put(`/admin/events/${event.id}/instalments`, {
      rules: { ...RULES, allowed: false },
    })
    .expect(200);
  await boss.put(url, { modes: { VIP: 'free' } }).expect(400);
  await boss.put(url, { modes: { VIP: null } }).expect(200);
  // Réglages impossibles.
  for (const bad of [
    { firstPercent: 101 },
    { maxPayments: 1 },
    { alertUrgent: 60 },
    { reminders: [0] },
    { refunds: { ...RULES.refunds, late: { percent: 120, fees: 'client' } } },
    { refunds: {} },
  ])
    await sa.put('/admin/instalments/rules', { ...RULES, ...bad }).expect(400);
});
