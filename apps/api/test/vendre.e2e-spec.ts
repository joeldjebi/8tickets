import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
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
  onSale,
  placesOf,
  type Papier,
  STANDARD_PLAN,
  standardZones,
} from '../src/halls/plan.js';
import type { TicketMailService as Mails } from '../src/orders/ticket-mail.service.js';
import type { WaitlistService as Waiting } from '../src/sell/waitlist.service.js';

process.loadEnvFile('.env');
const ORIGIN = 'https://site.test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_vendre_test');
if (!NAME.endsWith('_vendre_test')) throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const {
  events,
  orders,
  orderSeats,
  organizations,
  payments,
  promos,
  ticketTypes,
  users,
  venues,
  waitlist,
} = schema;

let app: NestExpressApplication;
let pool: pg.Pool;
let db: ReturnType<typeof drizzle>;
let storage: string;
let mails: Mails;
let waiting: Waiting;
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
    create: { width: 800, height: 800, channels: 3, background: '#0b5c6b' },
  })
    .webp()
    .toFile(join(storage, 'covers/x.webp'));
  Object.assign(process.env, {
    ORDER_FEE_XOF: '500',
    DATABASE_URL: base.toString(),
    STORAGE_DIR: storage,
    WEB_ORIGIN: ORIGIN,
    PAYMENT_SIMULATOR: 'true',
    FINEOPAY_BUSINESS_CODE: '',
    FINEOPAY_API_KEY: '',
    FIREBASE_SERVICE_ACCOUNT_PATH: join(storage, 'absent.json'),
  });
  const { AppModule } = await import('../src/app.module.js');
  const { setup } = await import('../src/setup.js');
  const { TicketMailService } =
    await import('../src/orders/ticket-mail.service.js');
  const { WaitlistService } = await import('../src/sell/waitlist.service.js');
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailTransport)
    .useValue(boite)
    .compile();
  app = mod.createNestApplication<NestExpressApplication>();
  setup(app);
  await app.init();
  mails = app.get(TicketMailService);
  waiting = app.get(WaitlistService);
}, 30_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  if (storage) await rm(storage, { recursive: true });
});

let ip = 0;
const call = (
  method: 'get' | 'post' | 'delete',
  path: string,
  body?: object,
  cookie = '',
) => {
  const r = request(app.getHttpServer())
    [method](`/api${path}`)
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', `10.1.${ip >> 8}.${ip++ & 255}`)
    .set('Cookie', cookie);
  return method === 'get' ? r : r.send(body ?? {});
};
let n = 0;
/** Événement en ligne, avec l'espace de son organisateur. */
async function show({
  startsAt = new Date('2099-01-01T20:00Z'),
  secured = null as boolean | null,
  paper = {} as Papier,
  /** Ne laisse en vente que quelques places. */
  capacity = 0,
} = {}) {
  const slug = `soiree-${++n}`;
  const [org] = await db
    .insert(organizations)
    .values({ name: slug })
    .returning();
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
      organizationId: org.id,
      venueId: venue.id,
      plan: STANDARD_PLAN,
      zones,
      paper,
      slug,
      title: slug,
      category: 'Concert',
      description: 'Un spectacle.',
      startsAt,
      doorsAt: new Date(startsAt.getTime() - 3_600_000),
      coverFile: 'x.webp',
      coverWidth: 800,
      coverHeight: 800,
      commissionBp: 1000,
      secured,
      status: 'published',
    })
    .returning();
  const room = capacities(STANDARD_PLAN, zones, 2);
  await db.insert(ticketTypes).values(
    (capacity ? [10000] : [10000, 5000]).map((priceXof, position) => ({
      eventId: event.id,
      position,
      name: `Cat ${position}`,
      priceXof,
      color: COLORS[position],
      capacity: capacity || room[position],
    })),
  );
  const email = `${slug}@test.ci`;
  await db.insert(users).values({
    organizationId: org.id,
    email,
    name: slug,
    role: 'organizer',
    passwordHash: await argon2.hash('motdepasse-test'),
  });
  const login = await call('post', '/auth/login', {
    email,
    password: 'motdepasse-test',
  });
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const mine = (
    method: 'get' | 'post' | 'delete',
    path: string,
    body?: object,
  ) => call(method, `/organizer/events/${event.id}${path}`, body, cookie);
  const open = onSale(STANDARD_PLAN, zones);
  const seats = (category: number) =>
    [...open].filter(([, c]) => c === category).map(([s]) => s);
  return { slug, id: event.id, cookie, mine, seats };
}
const buy = async (event: string, seats: string[], extra = {}) =>
  (await call('post', '/orders', { event, seats, ...extra }).expect(201)).body;
/** L'acheteur valide sur la fausse page de paiement, puis revient. */
async function finish(token: string, ref: string) {
  const { body } = await call('post', `/payments/simulator/${ref}`, {
    status: 'success',
  }).expect(200);
  const reference = new URL(body.url, ORIGIN).searchParams.get('reference');
  await call('post', `/orders/${token}/confirm`, { reference }).expect(200);
}
/** Paie avec le simulateur. */
async function pay(token: string) {
  const { body } = await call('post', `/orders/${token}/pay`, {
    method: 'wave',
    phone: '0700000000',
  }).expect(200);
  if (!body.url) return;
  const [p] = await db
    .select({ ref: payments.ref })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(eq(orders.token, token))
    .orderBy(sql`${payments.createdAt} desc`)
    .limit(1);
  await finish(token, p.ref);
}

it('applique un code promo, fige la commission sur le prix payé et tient la limite', async () => {
  const e = await show();
  const [a, b, c, d] = e.seats(0);
  const [cheap] = e.seats(1);
  await e.mine('post', '/promos', { code: 'x', percent: 20 }).expect(400);
  await e
    .mine('post', '/promos', { code: 'TEST', percent: 20, amountXof: 5 })
    .expect(400);
  await e
    .mine('post', '/promos', { code: 'TEST', percent: 20, categories: ['Z'] })
    .expect(400);
  await e
    .mine('post', '/promos', {
      code: 'été 20',
      percent: 20,
      categories: ['Cat 0'],
      maxSeats: 2,
    })
    .expect(201);
  await e.mine('post', '/promos', { code: 'ETE20', percent: 5 }).expect(409);

  const o = await buy(e.slug, [a, cheap]);
  expect(o).toMatchObject({ promos: true, promo: null, totalXof: 15500 });
  await call('post', `/orders/${o.token}/promo`, { code: 'FAUX' }).expect(404);
  const { body: less } = await call('post', `/orders/${o.token}/promo`, {
    code: 'ete 20',
  }).expect(200);
  expect(less).toMatchObject({
    promo: 'ETE20',
    discountXof: 2000,
    totalXof: 13500,
    feeXof: 500,
  });
  expect(less.seats.find((s: any) => s.id === a)).toMatchObject({
    priceXof: 8000,
    fullXof: 10000,
  });
  // Appliqué deux fois, il ne compte qu'une fois ; retiré, le prix revient.
  await call('post', `/orders/${o.token}/promo`, { code: 'ETE20' }).expect(200);
  const { body: back } = await call('post', `/orders/${o.token}/promo`, {
    code: '',
  }).expect(200);
  expect(back).toMatchObject({ promo: null, discountXof: 0, totalXof: 15500 });
  await call('post', `/orders/${o.token}/promo`, { code: 'ETE20' }).expect(200);

  // Trois acheteurs se jettent sur la dernière place au tarif réduit : un seul l'obtient.
  const rush = [];
  for (const s of [b, c, d]) rush.push(await buy(e.slug, [s]));
  const got = await Promise.all(
    rush.map((r) =>
      call('post', `/orders/${r.token}/promo`, { code: 'ETE20' }),
    ),
  );
  expect(got.map((g) => g.status).sort()).toEqual([200, 409, 409]);

  await pay(o.token);
  const [paid] = await db
    .select()
    .from(orders)
    .where(eq(orders.token, o.token));
  // 10 % de 8 000 + 5 000 F.
  expect(paid).toMatchObject({
    status: 'paid',
    totalXof: 13500,
    commissionXof: 1300,
  });
  await call('post', `/orders/${o.token}/promo`, { code: '' }).expect(409);
  const { body: view } = await e.mine('get', '/promotion').expect(200);
  expect(view.promos[0]).toMatchObject({
    code: 'ETE20',
    seats: 1,
    discountXof: 2000,
    ticketsXof: 13000,
  });

  // Payé trop tard : la dernière place réduite est partie entre-temps.
  const late = rush[got.findIndex((g) => g.status === 200)];
  const { url } = (
    await call('post', `/orders/${late.token}/pay`, {
      method: 'wave',
      phone: '0700000000',
    }).expect(200)
  ).body;
  await call('post', `/orders/${late.token}/promo`, { code: '' }).expect(409);
  await db
    .update(orders)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(orders.token, late.token));
  const other = rush.find((r) => r !== late)!;
  await call('post', `/orders/${other.token}/promo`, { code: 'ETE20' }).expect(
    200,
  );
  await pay(other.token);
  const ref = new URL(url, ORIGIN).searchParams.get('ref')!;
  await finish(late.token, ref);
  const { body: refused } = await call('get', `/orders/${late.token}`);
  expect(refused.status).toBe('refund');

  // Un code arrêté ne sert plus, mais ses ventes restent.
  const [promo] = await db
    .select()
    .from(promos)
    .where(eq(promos.eventId, e.id));
  const { body: off } = await e
    .mine('post', `/promos/${promo.id}`, { active: false })
    .expect(200);
  expect(off.promos[0]).toMatchObject({ active: false, seats: 2 });
});

it('offre une place pour une achetée, dans la même catégorie', async () => {
  const e = await show();
  const [a, b, c] = e.seats(0);
  const [x, y] = e.seats(1);
  await e
    .mine('post', '/promos', { code: 'DUO', oneFree: true, percent: 5 })
    .expect(400);
  await e.mine('post', '/promos', { code: 'DUO' }).expect(400);
  const { body: made } = await e
    .mine('post', '/promos', { code: 'DUO', oneFree: true, maxSeats: 2 })
    .expect(201);
  expect(made.promos[0]).toMatchObject({ oneFree: true, percent: null });

  // Une place de chaque : aucune paire.
  const alone = await buy(e.slug, [a, x]);
  const { body: no } = await call('post', `/orders/${alone.token}/promo`, {
    code: 'DUO',
  }).expect(400);
  expect(no.message).toMatch(/au moins 2 places/);

  // Trois places d'une catégorie et une d'une autre : une seule est offerte.
  await call('post', `/orders/${alone.token}/promo`, { code: '' }).expect(200);
  await db
    .update(orders)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(orders.token, alone.token));
  const o = await buy(e.slug, [a, b, c, y]);
  const { body: less } = await call('post', `/orders/${o.token}/promo`, {
    code: 'duo',
  }).expect(200);
  expect(less).toMatchObject({
    promo: 'DUO',
    discountXof: 10000,
    totalXof: 25500,
  });
  expect(less.seats.filter((s: any) => s.priceXof === 0)).toHaveLength(1);
  await pay(o.token);
  const [paid] = await db
    .select()
    .from(orders)
    .where(eq(orders.token, o.token));
  // 10 % de ce que le client a payé.
  expect(paid).toMatchObject({ status: 'paid', commissionXof: 2500 });

  // Il reste une place à offrir : deux paires en demandent deux.
  const four = await buy(e.slug, e.seats(0).slice(10, 14));
  await call('post', `/orders/${four.token}/promo`, { code: 'DUO' }).expect(
    409,
  );
});

it('laisse le super admin permettre ou non les réductions, et agir sur tous les événements', async () => {
  const e = await show();
  const other = await show();
  const [house] = await db
    .insert(organizations)
    .values({ name: 'Maison' })
    .returning();
  await db.insert(users).values({
    organizationId: house.id,
    email: 'chef@test.ci',
    name: 'Chef',
    role: 'super_admin',
    passwordHash: await argon2.hash('motdepasse-test'),
  });
  const login = await call('post', '/auth/login', {
    email: 'chef@test.ci',
    password: 'motdepasse-test',
  });
  const chef = login.headers['set-cookie'][0].split(';')[0];
  const put = (path: string, allowed: unknown, cookie = chef) =>
    request(app.getHttpServer())
      .put(`/api/admin/${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send({ allowed });
  const sa = (method: 'get' | 'post' | 'delete', path: string, body?: object) =>
    call(method, `/organizer/events/${e.id}${path}`, body, chef);

  await e.mine('post', '/promos', { code: 'AVANT', percent: 10 }).expect(201);
  await put(`events/${e.id}/promos`, false, e.cookie).expect(403);
  await put('promos', false, e.cookie).expect(403);
  await put('promos', null).expect(400);
  await put(`events/${e.id}/promos`, 'non').expect(400);

  // Interdites : plus de code nouveau, et l'ancien ne sert plus.
  await put('promos', false).expect(200);
  await e.mine('post', '/promos', { code: 'APRES', percent: 10 }).expect(403);
  const o = await buy(e.slug, [e.seats(0)[0]]);
  expect(o.promos).toBe(false);
  await call('post', `/orders/${o.token}/promo`, { code: 'AVANT' }).expect(404);
  // Une exception pour cet événement seulement.
  await put(`events/${e.id}/promos`, true).expect(200);
  await call('post', `/orders/${o.token}/promo`, { code: 'AVANT' }).expect(200);
  await other.mine('post', '/promos', { code: 'NON', percent: 10 }).expect(403);
  await put('promos', true).expect(200);

  // Le super admin voit et arrête un code, mais n'en crée pas chez un autre.
  const { body: seen } = await sa('get', '/promotion').expect(200);
  expect(seen).toMatchObject({ allowed: true, promos: [{ code: 'AVANT' }] });
  await sa('post', '/promos', { code: 'CHEF', percent: 50 }).expect(404);
  await sa('post', `/promos/${seen.promos[0].id}`, { active: false }).expect(
    200,
  );
  // Il invite et garde des places papier ; un autre organisateur, non.
  const guests = {
    guests: [{ name: 'Awa', email: 'awa@test.ci', seats: 1 }],
    category: 'Cat 0',
  };
  await call(
    'post',
    `/organizer/events/${e.id}/guests`,
    guests,
    other.cookie,
  ).expect(404);
  await call(
    'get',
    `/organizer/events/${e.id}/promotion`,
    undefined,
    other.cookie,
  ).expect(404);
  await call(
    'post',
    `/organizer/events/${e.id}/paper`,
    { paper: {} },
    other.cookie,
  ).expect(404);
  const { body: list } = await sa('post', '/guests', guests).expect(201);
  expect(list).toHaveLength(1);
  await sa('delete', `/guests/${list[0].id}`).expect(200);
  await sa('post', '/paper', { paper: {} }).expect(200);
  await sa('get', '/papers').expect(200);

  // L'organisateur le lit dans son historique, au nom de 8Tickets.
  const { body: log } = await call(
    'get',
    '/organizer/audit',
    undefined,
    e.cookie,
  ).expect(200);
  const own = log.list.filter((l: any) => l.name === '8Tickets');
  expect(own.map((l: any) => l.action)).toEqual([
    'Invitation annulée',
    'Invitations envoyées',
    'Code promo arrêté',
    'Autorisation des réductions changée',
  ]);
});

it('ne change pas le prix pendant un paiement et rend gratuit sans frais', async () => {
  const e = await show();
  const [a, b] = e.seats(0);
  await e.mine('post', '/promos', { code: 'OFFERT', percent: 100 });
  const o = await buy(e.slug, [a]);
  await call('post', `/orders/${o.token}/pay`, {
    method: 'wave',
    phone: '0700000000',
  }).expect(200);
  await call('post', `/orders/${o.token}/promo`, { code: 'OFFERT' }).expect(
    409,
  );
  const free = await buy(e.slug, [b]);
  const { body } = await call('post', `/orders/${free.token}/promo`, {
    code: 'OFFERT',
  }).expect(200);
  expect(body).toMatchObject({ totalXof: 0, feeXof: 0 });
  await pay(free.token);
  const { body: done } = await call('get', `/orders/${free.token}`);
  expect(done.status).toBe('paid');
});

it('compte les ventes de chaque lien de suivi', async () => {
  const e = await show();
  const autre = await show();
  const { body } = await e
    .mine('post', '/links', { name: 'Facebook' })
    .expect(201);
  const [link] = body.links;
  expect(link.url).toBe(`${ORIGIN}/evenement/${e.slug}?de=${link.code}`);
  await call('post', `/links/${link.code}`).expect(200);
  await call('post', '/links/inconnu').expect(200);
  const [a, b] = e.seats(1);
  const o = await buy(e.slug, [a, b], { from: link.code });
  await pay(o.token);
  // Le lien d'un autre événement ne s'attribue rien.
  const p = await buy(autre.slug, [a], { from: link.code });
  await pay(p.token);
  const { body: seen } = await e.mine('get', '/promotion').expect(200);
  expect(seen.links[0]).toMatchObject({
    name: 'Facebook',
    clicks: 1,
    orders: 1,
    seats: 2,
    ticketsXof: 10000,
  });
  await autre.mine('delete', `/links/${link.id}`).expect(200);
  expect((await e.mine('get', '/promotion')).body.links).toHaveLength(1);
  const { body: none } = await e.mine('delete', `/links/${link.id}`);
  expect(none.links).toHaveLength(0);
  await call(
    'get',
    `/organizer/events/${e.id}/promotion`,
    undefined,
    autre.cookie,
  ).expect(404);
});

it('prévient la liste d’attente une seule fois, quand une place se libère', async () => {
  const e = await show({ capacity: 1 });
  const [seat] = e.seats(0);
  await call('post', `/events/${e.slug}/waitlist`, {
    email: 'awa@test.ci',
  }).expect(400);
  const o = await buy(e.slug, [seat]);
  await call('post', `/events/${e.slug}/waitlist`, {}).expect(400);
  for (const email of ['Awa@test.ci', 'awa@test.ci', 'koffi@test.ci'])
    await call('post', `/events/${e.slug}/waitlist`, { email }).expect(200);
  boite.clear();
  await waiting.run();
  expect(boite.mails).toHaveLength(0);
  await db
    .update(orders)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(orders.token, o.token));
  await waiting.run();
  // Une place : un seul message, au premier inscrit.
  expect(boite.mails).toHaveLength(1);
  expect(JSON.stringify(boite.mails[0])).toContain('awa@test.ci');
  await waiting.run();
  expect(boite.mails).toHaveLength(1);
  // Une demi-heure plus tard, la place est toujours là : au suivant.
  await db
    .update(waitlist)
    .set({ toldAt: new Date(Date.now() - 31 * 60_000) })
    .where(eq(waitlist.email, 'awa@test.ci'));
  await waiting.run();
  expect(boite.mails).toHaveLength(2);
  const { body } = await e.mine('get', '/promotion');
  expect(body.waiting).toEqual({ total: 2, told: 2 });
});

it('invite sans frais ni commission, puis reprend les places', async () => {
  const e = await show();
  boite.clear();
  const { body: list } = await e
    .mine('post', '/guests', {
      category: 'Cat 0',
      guests: [
        { name: 'Radio Lagune', email: 'radio@test.ci', seats: 3 },
        { name: 'Awa', email: 'awa@test.ci', seats: 1 },
      ],
    })
    .expect(201);
  expect(list).toHaveLength(2);
  await mails.settled();
  expect(boite.mails).toHaveLength(2);
  expect(JSON.stringify(boite.mails)).toContain('Votre invitation');
  const made = await db.select().from(orders).where(eq(orders.eventId, e.id));
  for (const o of made)
    expect(o).toMatchObject({
      status: 'paid',
      totalXof: 0,
      feeXof: 0,
      commissionXof: 0,
    });
  // L'organisateur ne revoit pas les coordonnées en entier.
  expect(JSON.stringify(list)).not.toMatch(/Radio|Lagune|Awa|radio@|awa@/);
  const radio = list.find((g: any) => g.name === 'R••• L•••');
  expect(radio.email).toBe('r•••@test.ci');
  expect(radio.places).toHaveLength(3);
  // Trois places d'invités prises côte à côte, qui ne se vendent plus.
  const { body: taken } = await call('get', `/events/${e.slug}/seats`);
  expect(taken.taken).toHaveLength(4);
  const { body: after } = await e
    .mine('delete', `/guests/${radio.id}`)
    .expect(200);
  expect(after.find((g: any) => g.id === radio.id).cancelled).toBe(true);
  await e.mine('delete', `/guests/${radio.id}`).expect(404);
  expect(
    (await call('get', `/events/${e.slug}/seats`)).body.taken,
  ).toHaveLength(1);
  await e
    .mine('post', '/guests', {
      category: 'Cat 0',
      guests: Array.from({ length: 100 }, (_, i) => ({
        name: `Invité ${i}`,
        email: `i${i}@test.ci`,
        seats: 9,
      })),
    })
    .expect(400);
});

it('plafonne ensemble les invitations et le papier', async () => {
  const [first] = placesOf(STANDARD_PLAN);
  const e = await show({ paper: { [first.block]: [[1, 6]] } });
  const invite = (seats: number) =>
    e.mine('post', '/guests', {
      category: 'Cat 1',
      guests: [{ name: 'Awa', email: 'awa@test.ci', seats }],
    });
  await db.update(events).set({ freeMax: 5 }).where(eq(events.id, e.id));
  const { body: papers } = await e.mine('get', '/papers').expect(200);
  const category = papers.room.find((r: any) => r.free > 2).category;
  const print = (count: number) =>
    e.mine('post', '/papers', { label: 'Kiosque', category, count });
  await print(2).expect(201);
  const { body: no } = await invite(4).expect(409);
  expect(no.message).toContain('Il vous reste 3 billets sans commission');
  // Deux envois au même moment : un seul passe.
  const both = await Promise.all([invite(2), invite(2)]);
  expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  await print(2).expect(409);
  // Une vente normale ne compte pas ; une invitation annulée rend sa part.
  await buy(e.slug, e.seats(0).slice(-1));
  const { body: seen } = await e.mine('get', '').expect(200);
  expect(seen).toMatchObject({ freeLimit: 5, freeUsed: 4 });
  const { body: list } = await e.mine('get', '/guests');
  await e.mine('delete', `/guests/${list[0].id}`).expect(200);
  await invite(3).expect(201);
  // Zéro : aucun billet sans commission.
  await db.update(events).set({ freeMax: 0 }).where(eq(events.id, e.id));
  const { body: none } = await invite(1).expect(409);
  expect(none.message).toContain('Vous n’avez plus de billet sans commission');
});

describe.each([false, true])('billets papier (renforcé : %s)', (secured) => {
  it('entrent une fois, et plus après annulation', async () => {
    const [first] = placesOf(STANDARD_PLAN);
    const e = await show({
      startsAt: new Date(Date.now() + 2 * 3_600_000),
      secured,
      paper: { [first.block]: [[1, 6]] },
    });
    const { body: before } = await e.mine('get', '/papers').expect(200);
    const room = before.room.find((r: any) => r.free);
    expect(room.free).toBeGreaterThan(3);
    await e
      .mine('post', '/papers', {
        label: 'Kiosque',
        category: room.category,
        count: 500,
      })
      .expect(409);
    const { body: made } = await e
      .mine('post', '/papers', {
        label: 'Kiosque Marcory',
        category: room.category,
        count: 4,
      })
      .expect(201);
    const [batch] = made.batches;
    expect(batch).toMatchObject({ total: 4, sold: 0, void: 0, entered: 0 });
    const pdf = await e
      .mine('get', `/papers/${batch.id}/pdf`)
      .buffer()
      .parse((res, done) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => done(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    // Ces places ne peuvent plus repartir en vente en ligne.
    await e.mine('post', '/paper', { paper: {} }).expect(409);
    // Et l'argent en ligne ne bouge pas.
    const { body: detail } = await e.mine('get', '').expect(200);
    expect(detail).toMatchObject({ sold: 0, revenueXof: 0 });

    const { body: gates } = await e.mine('post', '/gates', { name: 'Porte A' });
    const token = gates.gates[0].url.split('/').pop();
    const { device } = (
      await call('post', `/gate/${token}/open`, { pin: gates.gates[0].pin })
    ).body;
    const codes = await db
      .select({ id: orderSeats.id, code: orderSeats.code })
      .from(orderSeats)
      .innerJoin(orders, eq(orders.id, orderSeats.orderId))
      .innerJoin(
        schema.paperTickets,
        eq(schema.paperTickets.seatId, orderSeats.id),
      )
      .where(eq(orders.eventId, e.id))
      .orderBy(schema.paperTickets.number);
    const scan = async (code: string, since?: string) =>
      (
        await call('post', `/gate/${token}`, {
          device,
          since,
          scans: [{ id: randomUUID(), code, at: new Date().toISOString() }],
        }).expect(200)
      ).body;
    const one = await scan(codes[0].code);
    expect(one.secured).toBe(secured);
    expect(one.results[0].status).toBe('ok');
    const print = createHash('sha256').update(codes[1].code).digest('hex');
    expect(one.tickets.map((t: any) => t[0])).toContain(print);
    // Une photocopie est refusée.
    expect((await scan(codes[0].code)).results[0].status).toBe('used');
    await e
      .mine('post', `/papers/${batch.id}`, { from: 1, to: 2, state: 'void' })
      .expect(409);
    await e
      .mine('post', `/papers/${batch.id}`, { from: 2, to: 9, state: 'sold' })
      .expect(400);
    await e
      .mine('post', `/papers/${batch.id}`, { from: 3, to: 3, state: 'sold' })
      .expect(200);
    const { body: end } = await e
      .mine('post', `/papers/${batch.id}`, { from: 2, to: 2, state: 'void' })
      .expect(200);
    expect(end.batches[0]).toMatchObject({
      total: 4,
      sold: 2,
      void: 1,
      entered: 1,
    });
    const gone = await scan(codes[1].code, one.now);
    expect(gone.results[0].status).toBe('unknown');
    expect(gone.gone).toEqual([print]);
    // Un billet acheté en ligne garde sa protection : son code fixe ne passe pas.
    if (secured) {
      const [seat] = e.seats(1);
      const o = await buy(e.slug, [seat]);
      await call('post', `/orders/${o.token}/pay`, {
        method: 'wave',
        phone: '0700000000',
        email: 'acheteur@test.ci',
      }).expect(200);
      await db
        .update(orders)
        .set({ status: 'paid', paidAt: new Date() })
        .where(eq(orders.token, o.token));
      const [online] = await db
        .select({ code: orderSeats.code })
        .from(orderSeats)
        .innerJoin(orders, eq(orders.id, orderSeats.orderId))
        .where(eq(orders.token, o.token));
      expect((await scan(online.code)).results[0].status).toBe('copy');
    }
  });
});

it('copie un événement à d’autres dates, avec sa propre affiche', async () => {
  const e = await show();
  const dates = ['2099-02-01', '2099-02-08'].map((d) => ({
    startsAt: `${d}T20:00:00Z`,
    doorsAt: `${d}T18:30:00Z`,
  }));
  await e
    .mine('post', '/duplicate', {
      dates: [{ startsAt: '2020-01-01T20:00Z', doorsAt: '2020-01-01T19:00Z' }],
    })
    .expect(400);
  await e
    .mine('post', '/duplicate', { dates: [dates[0], dates[0]] })
    .expect(400);
  const { body } = await e.mine('post', '/duplicate', { dates }).expect(201);
  expect(body).toHaveLength(2);
  const files = new Set(['x.webp']);
  for (const { id } of body) {
    const [copy] = await db.select().from(events).where(eq(events.id, id));
    expect(copy).toMatchObject({
      status: 'draft',
      title: e.slug,
      commissionBp: 1000,
      coverWidth: 800,
    });
    expect(
      copy.coverFile && existsSync(join(storage, 'covers', copy.coverFile)),
    ).toBe(true);
    files.add(copy.coverFile!);
    const types = await db
      .select()
      .from(ticketTypes)
      .where(eq(ticketTypes.eventId, id));
    expect(types).toHaveLength(2);
  }
  expect(files.size).toBe(3);
});

it('donne un fichier d’agenda', async () => {
  const e = await show();
  const res = await call('get', `/events/${e.slug}/calendar.ics`).expect(200);
  expect(res.headers['content-type']).toContain('text/calendar');
  expect(res.text).toContain('DTSTART:20990101T200000Z');
  expect(res.text).toContain(`URL:${ORIGIN}/evenement/${e.slug}`);
  await call('get', '/events/inconnu/calendar.ics').expect(404);
});

it('montre au super admin les spectateurs et les installations de l’app', async () => {
  const e = await show();
  const [a, b, c] = e.seats(0);
  const o = await buy(e.slug, [a, b, c]);
  await pay(o.token);
  await e
    .mine('post', '/guests', {
      guests: [{ name: 'Awa Koné', email: 'awa@test.ci', seats: 1 }],
      category: 'Cat 1',
    })
    .expect(201);
  // Une réservation jamais payée n'est pas un spectateur.
  await buy(e.slug, [e.seats(0)[10]]);
  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.token, o.token));
  const held = await db
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.orderId, order.id));
  const seat = (id: string) => held.find((h) => h.seat === id)!.id;
  // Un billet envoyé à un ami, un autre scanné à la porte, la commande ouverte dans l'app.
  await db.insert(schema.passes).values({
    token: 'jeton-ami',
    seatId: seat(b),
    email: 'ami@test.ci',
  });
  const [gate] = await db
    .insert(schema.gates)
    .values({ eventId: e.id, name: 'Porte', token: `porte-${e.slug}` })
    .returning();
  await db.insert(schema.checkins).values({
    id: randomUUID(),
    seatId: seat(a),
    gateId: gate.id,
    accepted: true,
    scannedAt: new Date(),
  });
  await db.insert(schema.pushDevices).values({
    orderId: order.id,
    token: 'telephone',
    platform: 'ios',
    knownStart: new Date(),
    knownPlace: 'ici',
  });

  await db
    .insert(organizations)
    .values({ name: 'Maison 2' })
    .returning()
    .then(async ([house]) =>
      db.insert(users).values({
        organizationId: house.id,
        email: 'chef2@test.ci',
        name: 'Chef',
        role: 'super_admin',
        passwordHash: await argon2.hash('motdepasse-test'),
      }),
    );
  const login = await call('post', '/auth/login', {
    email: 'chef2@test.ci',
    password: 'motdepasse-test',
  });
  const chef = login.headers['set-cookie'][0].split(';')[0];
  const read = async (path: string) =>
    (await call('get', `/admin/reports/${path}`, undefined, chef).expect(200))
      .body;
  await call('get', '/admin/reports/attendees', undefined, e.cookie).expect(
    403,
  );

  const all = await read(`attendees?event=${e.id}`);
  expect(all.totals).toEqual({ tickets: 4, entered: 1, absent: 0, app: 2 });
  const of = (id: string) => all.list.find((x: any) => x.seat === id);
  expect(of(a)).toMatchObject({ state: 'entres', app: 'ios', kind: 'achat' });
  // Le billet envoyé montre l'ami, jamais le numéro de l'acheteur.
  expect(of(b)).toMatchObject({
    kind: 'recu',
    email: 'ami@test.ci',
    phone: null,
    app: null,
  });
  expect(of(c)).toMatchObject({ state: 'attendus', kind: 'achat' });
  expect(of(c).phone).toMatch(/0700000000/);
  const inside = await read(`attendees?event=${e.id}&view=entres`);
  expect(inside.list).toHaveLength(1);
  expect(inside.totals.tickets).toBe(4);
  const found = await read(`attendees?event=${e.id}&q=awa`);
  expect(found.list).toMatchObject([{ name: 'Awa Koné', kind: 'invite' }]);
  // Passé sans scan : pas venu.
  await db
    .update(events)
    .set({
      startsAt: new Date(Date.now() - 2 * 86_400_000),
      doorsAt: new Date(Date.now() - 2 * 86_400_000 - 3_600_000),
    })
    .where(eq(events.id, e.id));
  expect((await read(`attendees?event=${e.id}`)).totals.absent).toBe(3);
  const file = await call(
    'get',
    `/admin/reports/export/spectateurs?event=${e.id}&format=csv`,
    undefined,
    chef,
  ).expect(200);
  expect(file.text).toContain('Pas venu');
  await call(
    'get',
    '/organizer/reports/export/spectateurs',
    undefined,
    e.cookie,
  ).expect(404);

  await call('post', '/app/installs', { platform: 'windows' }).expect(400);
  for (const platform of ['ios', 'android', 'android'])
    await call('post', '/app/installs', { platform }).expect(200);
  const week = await read('installs?days=7');
  expect(week).toMatchObject({
    all: 3,
    totals: { ios: 1, android: 2, total: 3 },
    previous: { total: 0 },
  });
  expect(week.series).toHaveLength(7);
  expect(week.series.at(-1)).toMatchObject({ ios: 1, android: 2 });
  expect((await read('installs?days=365')).step).toBe('month');
});
