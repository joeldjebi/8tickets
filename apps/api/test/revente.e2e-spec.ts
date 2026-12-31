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
import { generateKeyPairSync, sign } from 'node:crypto';
import { COLORS, planLibre } from '../src/halls/plan.js';
import { PlanMail } from '../src/mail/mails-gestion.js';
import { TicketsMail } from '../src/mail/mails.js';
import { ResaleAskMail } from '../src/mail/mails-gestion.js';
import { DEFAULT_RESALE } from '../src/resale/resale.rules.js';
import { ResalesService } from '../src/resale/resales.service.js';
import { WaitlistService } from '../src/sell/waitlist.service.js';
import { WaitMail } from '../src/mail/mails.js';

process.loadEnvFile('.env');
const ORIGIN = 'https://site.test';
const PASSWORD = 'mot-de-passe-test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_revente_test');
if (!NAME.endsWith('_revente_test')) throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const { events, orders, organizations, ticketTypes, users, resales } = schema;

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

const site = browser();
const RULES = { ...DEFAULT_RESALE, on: true, feePercent: 2 };
const HOUR = 3_600_000;
let sa: ReturnType<typeof browser>;
let sweep: () => Promise<void>;
beforeAll(async () => {
  sa = await login('patron@x.test');
  await sa.put('/admin/resales/rules', RULES).expect(200);
  sweep = async () => {
    // Un passage est peut-être déjà en cours : le suivant voit tout.
    await app.get(ResalesService).run();
    await app.get(ResalesService).run();
  };
});

let n = 0;
/** Un événement sans places numérotées : `room` billets VIP à 10 000 F, et 5 à 4 000 F. */
async function soiree(room = 1, over = {}) {
  const slug = `soiree-${++n}`;
  const [org] = await db
    .insert(organizations)
    .values({ name: slug })
    .returning();
  const startsAt = new Date(Date.now() + 1440 * HOUR);
  const [event] = await db
    .insert(events)
    .values({
      organizationId: org.id,
      placeName: 'Le Palais',
      placeCommune: 'Cocody',
      ...planLibre([room, 5]),
      slug,
      title: slug,
      category: 'Concert',
      description: 'Une soirée.',
      startsAt,
      doorsAt: new Date(startsAt.getTime() - HOUR),
      coverFile: 'x.webp',
      coverWidth: 80,
      coverHeight: 80,
      status: 'published',
      commissionBp: 1000,
      resale: true,
      ...over,
    })
    .returning();
  await db.insert(ticketTypes).values(
    [10000, 4000].map((priceXof, position) => ({
      eventId: event.id,
      position,
      name: ['VIP', 'Tribune'][position],
      priceXof,
      color: COLORS[position],
      capacity: [room, 5][position],
    })),
  );
  return event;
}
let who = 0;
const mailOf = () => `c${++who}@x.test`;
const view = async (token: string) =>
  (await site.get(`/orders/${token}`).expect(200)).body;
const start = (token: string, email?: string) =>
  site.post(`/orders/${token}/pay`, {
    method: 'wave',
    phone: '07 00 00 00 01',
    ...(email && { email }),
  });
async function settle(url: string) {
  const ref = new URL(url).searchParams.get('ref');
  const { body } = await site
    .post(`/payments/simulator/${ref}`, { status: 'success' })
    .expect(200);
  const back = new URL(body.url, ORIGIN);
  return (
    await site
      .post(`/orders/${back.pathname.split('/')[2]}/confirm`, {
        reference: back.searchParams.get('reference'),
      })
      .expect(200)
  ).body;
}
const pay = async (token: string, email = mailOf()) =>
  settle((await start(token, email).expect(200)).body.url);
/** Un client avec ses billets payés. */
async function buy(slug: string, seats = ['Libre A/1']) {
  const { body } = await site
    .post('/orders', { event: slug, seats })
    .expect(201);
  const email = mailOf();
  const order = await pay(body.token, email);
  return {
    token: body.token as string,
    email,
    order,
    refs: order.seats.map((s: any) => s.resale?.ref) as string[],
  };
}
const ask = (token: string, ref: string, more = {}) =>
  site.post(`/orders/${token}/resale`, { ref, ...more });
/** La liste de l'événement, et la même chose dans la liste de tout le site. */
const offers = async (slug: string) => {
  const list = (await site.get(`/events/${slug}/resales`).expect(200))
    .body as any[];
  const all = (await site.get('/resales').expect(200)).body as any[];
  expect(all.filter((o) => o.event === slug)).toEqual(
    list.map((o) => ({ event: slug, ...o })),
  );
  const prices = all.map((o) => o.totalXof);
  expect(prices).toEqual(prices.toSorted((a, b) => a - b));
  return list;
};
const rowOf = async (eventId: string) =>
  (await db.select().from(resales).where(eq(resales.eventId, eventId))).at(-1)!;
/** Un billet demandé en revente, puis accepté par le super admin. */
async function listed(room = 1, over = {}) {
  const event = await soiree(room, over);
  const seller = await buy(event.slug);
  await ask(seller.token, seller.refs[0]).expect(200);
  const { id } = await rowOf(event.id);
  await sa.post(`/admin/resales/${id}/confirm`).expect(200);
  return { event, seller, id };
}
const take = (slug: string, id: string) =>
  site.post(`/events/${slug}/resales/${id}/order`);

it('revend un billet : accord, prix majoré, billet neuf, argent du vendeur', async () => {
  const event = await soiree(1);
  const seller = await buy(event.slug);
  const old = seller.order.seats[0];
  expect(old.resale).toMatchObject({
    state: 'possible',
    priceXof: 10000,
    feeXof: 200,
    backXof: 9800,
    totalXof: 11000,
    manual: true,
  });
  await ask(seller.token, seller.refs[0]).expect(200);
  await ask(seller.token, seller.refs[0]).expect(409);
  // Pas d'accord : personne ne le voit. L'équipe est prévenue.
  expect(await offers(event.slug)).toEqual([]);
  await mail(ResaleAskMail, 'patron@x.test');
  const { id } = await rowOf(event.id);
  await take(event.slug, id).expect(409);
  await sa.post(`/admin/resales/${id}/confirm`).expect(200);
  await sa.post(`/admin/resales/${id}/confirm`).expect(409);
  expect((await mail(PlanMail, seller.email)).subject).toBe(
    `En vente : ${event.slug}`,
  );
  expect(await offers(event.slug)).toMatchObject([
    { id, category: 'VIP', priceXof: 10000, feeXof: 1000, totalXof: 11000 },
  ]);

  const money = async () => ({
    due: (
      await sa.get(`/admin/payouts?org=${event.organizationId}`).expect(200)
    ).body.totals,
    sum: (await sa.get(`/admin/events/${event.id}/summary`).expect(200)).body,
  });
  const before = await money();
  const { body: order } = await take(event.slug, id).expect(201);
  expect(order).toMatchObject({
    status: 'pending',
    resale: true,
    emailRequired: true,
    feeXof: 1000,
    totalXof: 11000,
    offer: null,
    seats: [{ category: 'VIP', priceXof: 10000 }],
  });
  expect(order.seats[0].code).toBeUndefined();
  // Un seul acheteur à la fois, et le vendeur ne peut plus reculer.
  expect(await offers(event.slug)).toEqual([]);
  await take(event.slug, id).expect(409);
  await site
    .post(`/orders/${seller.token}/resale/withdraw`, { ref: old.resale.ref })
    .expect(409);
  await sa.post(`/admin/resales/${id}/refuse`, { reason: 'Non' }).expect(409);
  expect((await view(seller.token)).seats[0].resale.state).toBe('buying');
  // Un code promo vide ne doit pas rendre le billet gratuit.
  await site.post(`/orders/${order.token}/promo`, { code: '' }).expect(400);
  await start(order.token).expect(400);

  const email = mailOf();
  const bought = await pay(order.token, email);
  expect(bought).toMatchObject({
    status: 'paid',
    token: order.token,
    resale: true,
    totalXof: 11000,
    feeXof: 1000,
    receivedFrom: null,
  });
  expect(bought.seats[0].code).toMatch(/^8T/);
  expect(bought.seats[0].code).not.toBe(old.code);
  expect(bought.seats[0].resale).toBeUndefined();
  await mail(TicketsMail, email);

  // L'ancien propriétaire n'a plus de billet, et ne sait pas qui l'a acheté.
  const after = await view(seller.token);
  expect(after.seats[0]).toMatchObject({
    sent: { to: '', canTakeBack: false },
    resale: { state: 'sold', backXof: 9800, refundedAt: null },
  });
  expect(after.seats[0].code).toBeUndefined();
  await site.get(`/orders/${seller.token}/tickets/pdf`).expect(409);
  await site.get(`/orders/${order.token}/tickets/pdf`).expect(200);
  await ask(order.token, old.resale.ref).expect(400);
  await sweep();
  expect((await mail(PlanMail, seller.email, 2)).subject).toBe(
    `Billet revendu : ${event.slug}`,
  );

  // Les chiffres de l'organisateur ne bougent pas.
  const now = await money();
  expect(now.due).toEqual(before.due);
  expect(now.sum).toMatchObject({
    orders: before.sum.orders,
    seats: before.sum.seats,
    grossXof: before.sum.grossXof,
  });

  // Le remboursement du vendeur se suit avec les autres.
  const path = `/admin/payments/refunds?event=${event.id}`;
  const { body: todo } = await sa.get(path).expect(200);
  expect(todo).toMatchObject({
    count: 1,
    amountXof: 9800,
    list: [{ id, resale: true, method: 'wave', phone: '0700000001' }],
  });
  await sa
    .post('/admin/payments/refunds/done', { ids: [id], reference: 'W-1' })
    .expect(200);
  await sa.post('/admin/payments/refunds/done', { ids: [id] }).expect(404);
  await sweep();
  expect((await mail(PlanMail, seller.email, 3)).html).toContain('W-1');
  expect((await sa.get(path).expect(200)).body.count).toBe(0);
  await sa.post(`/admin/payments/refunds/${id}/undo`).expect(200);
  await sweep();
  expect((await sa.get(path).expect(200)).body.count).toBe(1);
  expect(
    boite.mails.filter(
      (m) => m.mail === PlanMail && m.to[0].address === seller.email,
    ),
  ).toHaveLength(3);
});

it('refuse avec un motif, laisse retirer, et arrête à temps', async () => {
  const { event, seller, id } = await listed();
  const [ref] = seller.refs;
  await site
    .post(`/orders/${seller.token}/resale/withdraw`, { ref })
    .expect(200);
  expect(await offers(event.slug)).toEqual([]);
  await ask(seller.token, ref).expect(200);
  const second = await rowOf(event.id).then(async () =>
    (await db.select().from(resales).where(eq(resales.eventId, event.id))).find(
      (r) => r.status === 'requested',
    )!,
  );
  expect(second.id).not.toBe(id);
  await sa.post(`/admin/resales/${second.id}/refuse`, {}).expect(400);
  await sa
    .post(`/admin/resales/${second.id}/refuse`, { reason: 'Trop tôt.' })
    .expect(200);
  const seen = await view(seller.token);
  expect(seen.seats[0]).toMatchObject({
    code: expect.stringMatching(/^8T/),
    resale: { state: 'possible', reason: 'Trop tôt.' },
  });
  await sweep();
  expect((await mail(PlanMail, seller.email, 2)).subject).toContain('refusée');
  // Moins de trois heures avant : fin des reventes.
  await ask(seller.token, ref).expect(200);
  await db
    .update(events)
    .set({ startsAt: new Date(Date.now() + 2 * HOUR), doorsAt: new Date() })
    .where(eq(events.id, event.id));
  await sweep();
  const all = await db
    .select()
    .from(resales)
    .where(eq(resales.eventId, event.id));
  expect(all.map((r) => r.status).sort()).toEqual([
    'closed',
    'refused',
    'withdrawn',
  ]);
  await ask(seller.token, ref).expect(400);
});

it('ne propose que ce qui peut se vendre, là où c’est ouvert', async () => {
  // Il reste des places neuves : elles partent d'abord.
  const { event, seller, id } = await listed(2);
  expect(await offers(event.slug)).toEqual([]);
  await take(event.slug, id).expect(409);
  await buy(event.slug, ['Libre A/2']);
  expect(await offers(event.slug)).toHaveLength(1);

  // L'interrupteur général coupe tout, celui de l'événement seulement le sien.
  await sa.put('/admin/resales/rules', { ...RULES, on: false }).expect(200);
  expect(await offers(event.slug)).toEqual([]);
  await sa.put('/admin/resales/rules', RULES).expect(200);
  const boss = await person(`boss${n}@x.test`, event.organizationId);
  const other = await person(
    `aide${n}@x.test`,
    event.organizationId,
    'assistant',
  );
  const path = `/organizer/events/${event.id}/resale`;
  await other.put(path, { on: false }).expect(403);
  await boss.put(path, { on: false }).expect(200);
  expect(await offers(event.slug)).toEqual([]);
  expect((await boss.put(path, { on: true }).expect(200)).body).toMatchObject({
    allowed: true,
    on: true,
    listed: 1,
  });
  await sa.put(path, { on: false }).expect(200);
  await boss.put(path, { on: true }).expect(400);
  await sa.put(path, { on: true }).expect(200);
  expect(await offers(event.slug)).toHaveLength(1);
  await boss.get('/admin/resales').expect(403);

  // Le billet a servi : il disparaît de la vente, même pendant qu'on regarde.
  const { rows } = await pool.query(
    'select seat_id from resales where id = $1',
    [id],
  );
  const [gate] = await db
    .insert(schema.gates)
    .values({
      eventId: event.id,
      name: 'Porte',
      token: `porte-${n}`,
      code: '1234',
    } as any)
    .returning();
  await db.insert(schema.checkins).values({
    id: crypto.randomUUID(),
    seatId: rows[0].seat_id,
    gateId: gate.id,
    scannedAt: new Date(),
    accepted: true,
  });
  expect(await offers(event.slug)).toEqual([]);
  await sweep();
  expect((await rowOf(event.id)).status).toBe('closed');
  await ask(seller.token, seller.refs[0]).expect(409);
});

it('rend l’argent si le billet n’est plus à prendre, et remet en vente si on abandonne', async () => {
  const { event, seller, id } = await listed();
  const { body: slow } = await take(event.slug, id).expect(201);
  const { body: page } = await start(slow.token, mailOf()).expect(200);
  // Le temps passe : le billet revient en vente, un autre le prend.
  await db
    .update(orders)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(orders.token, slow.token));
  expect(await offers(event.slug)).toHaveLength(1);
  const { body: quick } = await take(event.slug, id).expect(201);
  expect((await settle(page.url)).status).toBe('refund');
  expect((await pay(quick.token)).status).toBe('paid');
  const list = (
    await sa.get(`/admin/payments/refunds?event=${event.id}`).expect(200)
  ).body;
  expect(list.list.map((r: any) => [r.resale, r.amountXof])).toEqual(
    expect.arrayContaining([
      [false, 11000],
      [true, 9800],
    ]),
  );
  expect((await view(seller.token)).seats[0].resale.state).toBe('sold');
});

it('événement annulé : chacun récupère une seule fois son argent', async () => {
  const event = await soiree(2);
  const seller = await buy(event.slug, ['Libre A/1', 'Libre A/2']);
  await ask(seller.token, seller.refs[0]).expect(200);
  const { id } = await rowOf(event.id);
  await sa.post(`/admin/resales/${id}/confirm`).expect(200);
  const { body: order } = await take(event.slug, id).expect(201);
  await pay(order.token);
  await sa
    .post(`/admin/events/${event.id}/cancel`, { reason: 'Artiste malade.' })
    .expect(200);
  // Le vendeur garde le prix de sa revente, et ne se fait rendre que l'autre billet.
  expect((await view(seller.token)).refund.amountXof).toBe(10500);
  expect(await view(order.token)).toMatchObject({
    status: 'refund',
    refund: { amountXof: 11000, done: false },
  });
  const { body } = await sa
    .get(`/admin/payments/refunds?event=${event.id}`)
    .expect(200);
  expect(body).toMatchObject({ count: 3, amountXof: 10500 + 11000 + 9800 });
});

it('billet renforcé : le téléphone porteur signe, et le billet ne s’envoie plus', async () => {
  const event = await soiree(1, { secured: true });
  const seller = await buy(event.slug);
  const [ref] = seller.refs;
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const key = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(x!, 'base64url'),
    Buffer.from(y!, 'base64url'),
  ]).toString('base64url');
  const at = Math.floor(Date.now() / 1000);
  const signed = (text: string) => ({
    ref,
    at,
    signature: sign('sha256', Buffer.from(text), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    }).toString('base64url'),
  });
  await ask(seller.token, ref).expect(400);
  await site.post(`/orders/${seller.token}/device`, { key }).expect(200);
  const good = signed(`8tickets/revente/${ref}/${at}`);
  await ask(seller.token, ref, { ...good, at: at - 1 }).expect(403);
  await ask(seller.token, ref, good).expect(200);
  await site
    .post(`/orders/${seller.token}/send`, {
      ...signed(`8tickets/envoi/${ref}/ami@x.test/${at}`),
      email: 'ami@x.test',
    })
    .expect(409);
  const { id } = await rowOf(event.id);
  await sa.post(`/admin/resales/${id}/confirm`).expect(200);
  const { body: order } = await take(event.slug, id).expect(201);
  const bought = await pay(order.token);
  expect(bought).toMatchObject({ secured: true, received: false });
  // Le vendeur ne reprend pas ce qu'il a vendu.
  await site
    .post(
      `/orders/${seller.token}/take-back`,
      signed(`8tickets/reprise/${ref}/${at}`),
    )
    .expect(409);
  const { body: screen } = await site
    .get(`/orders/${seller.token}/tickets/screen`)
    .expect(200);
  expect(screen.tickets[0].resale.state).toBe('sold');
});

it('sans accord un par un, part de l’organisateur, et liste d’attente prévenue', async () => {
  await sa
    .put('/admin/resales/rules', {
      ...RULES,
      manual: false,
      markupPercent: 12.5,
      organizerPercent: 40,
    })
    .expect(200);
  for (const bad of [
    { markupPercent: -1 },
    { feePercent: 101 },
    { closeHours: 1.5 },
  ])
    await sa.put('/admin/resales/rules', { ...RULES, ...bad }).expect(400);
  const event = await soiree(1);
  const seller = await buy(event.slug);
  await buy(
    event.slug,
    [1, 2, 3, 4, 5].map((i) => `Libre B/${i}`),
  );
  const fan = mailOf();
  await site.post(`/events/${event.slug}/waitlist`, { email: fan }).expect(200);
  await ask(seller.token, seller.refs[0]).expect(200);
  const [offer] = await offers(event.slug);
  expect(offer.totalXof).toBe(11250);
  await app.get(WaitlistService).run();
  await mail(WaitMail, fan);
  const net = async () =>
    (await sa.get(`/admin/payouts?org=${event.organizationId}`)).body.totals
      .netXof;
  const before = await net();
  const { body: order } = await take(event.slug, offer.id).expect(201);
  await pay(order.token);
  expect(await net()).toBe(before + 500);
  const { body: all } = await sa.get('/admin/resales').expect(200);
  expect(all.list[0]).toMatchObject({ status: 'sold', markupXof: 1250 });
  await sa.put('/admin/resales/rules', RULES).expect(200);
});
