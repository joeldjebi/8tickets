import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import * as schema from '../src/db/schema.js';
import { STANDARD_PLAN, standardZones } from '../src/halls/plan.js';
import { ReviewMail } from '../src/reviews/review.mail.js';
import { ReviewsService } from '../src/reviews/reviews.service.js';

process.loadEnvFile('.env');
const ORIGIN = 'https://site.test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_confort_test');
if (!NAME.endsWith('_confort_test')) throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const { checkins, events, gates, orders, orderSeats, passes, refusals } =
  schema;
const HOUR = 3_600_000;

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
  storage = await mkdtemp(join(tmpdir(), '8tickets-'));
  Object.assign(process.env, {
    DATABASE_URL: base.toString(),
    STORAGE_DIR: storage,
    WEB_ORIGIN: ORIGIN,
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
}, 30_000);
afterAll(async () => {
  vi.useRealTimers();
  await app?.close();
  await pool?.end();
  if (storage) await rm(storage, { recursive: true });
});

const api = () => request(app.getHttpServer());
let n = 0;
async function show(startsAt: Date) {
  const slug = `soir-${++n}`;
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: slug })
    .returning();
  const [event] = await db
    .insert(events)
    .values({
      organizationId: org.id,
      placeName: 'Salle',
      placeCommune: 'Cocody',
      plan: STANDARD_PLAN,
      zones: standardZones(1),
      slug,
      title: slug,
      category: 'Concert',
      description: 'Un spectacle.',
      startsAt,
      doorsAt: startsAt,
      coverFile: 'x.webp',
      status: 'published',
    })
    .returning();
  return { id: event.id, orgId: org.id };
}
async function buy(eventId: string, seats: string[], email = `a${++n}@x.test`) {
  const [order] = await db
    .insert(orders)
    .values({
      token: randomUUID(),
      eventId,
      status: 'paid',
      email,
      feeXof: 0,
      totalXof: 1000,
      expiresAt: new Date(),
      paidAt: new Date(),
      mailedAt: new Date(),
    })
    .returning();
  const rows = await db
    .insert(orderSeats)
    .values(
      seats.map((seat) => ({
        orderId: order.id,
        eventId,
        seat,
        category: 'Public',
        priceXof: 1000,
        code: randomUUID(),
      })),
    )
    .returning();
  return { ...order, seats: rows };
}
async function login(role: 'organizer' | 'admin' | 'super_admin', org: string) {
  const email = `${role}-${++n}@x.test`;
  await db.insert(schema.users).values({
    email,
    name: email,
    role,
    organizationId: org,
    passwordHash: await argon2.hash('motdepasse-long'),
  });
  const res = await api()
    .post('/api/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password: 'motdepasse-long' })
    .expect(200);
  const cookie = res.headers['set-cookie'][0].split(';')[0];
  return (method: 'get' | 'post', path: string) =>
    api()[method](`/api${path}`).set('Origin', ORIGIN).set('Cookie', cookie);
}
const gate = async (eventId: string, name: string) =>
  (
    await db
      .insert(gates)
      .values({ eventId, name, token: randomUUID() })
      .returning()
  )[0];
const enter = (seatId: string, gateId: string, accepted = true) =>
  db.insert(checkins).values({
    id: randomUUID(),
    seatId,
    gateId,
    accepted,
    scannedAt: new Date(),
  });
const put = (token: string, body: object) =>
  api().put(`/api/orders/${token}/review`).set('Origin', ORIGIN).send(body);
const review = async (token: string) =>
  (await api().get(`/api/orders/${token}/review`).expect(200)).body;

test('le jour J : entrées et refus en direct, porte par porte, chacun chez soi', async () => {
  const e = await show(new Date());
  const other = await show(new Date());
  const o = await buy(e.id, ['A1-1', 'A1-2', 'A1-3']);
  const [a, b, coupee] = [
    await gate(e.id, 'Porte A'),
    await gate(e.id, 'Porte B'),
    await gate(e.id, 'Jamais servie'),
  ];
  await db
    .update(gates)
    .set({ revokedAt: new Date() })
    .where(eq(gates.id, coupee.id));
  await enter(o.seats[0].id, a.id);
  await enter(o.seats[0].id, b.id, false); // déjà utilisé
  await enter(o.seats[1].id, b.id);
  await db.insert(refusals).values([
    { id: randomUUID(), gateId: b.id, reason: 'stale' },
    { id: randomUUID(), gateId: b.id, reason: 'unknown' },
    { id: randomUUID(), gateId: b.id, reason: 'unknown' },
  ]);

  const mine = await login('organizer', e.orgId);
  const { body } = await mine('get', `/organizer/events/${e.id}/live`).expect(
    200,
  );
  expect(body).toMatchObject({
    total: 3,
    entered: 2,
    refused: 4,
    recent: 2,
    categories: [{ name: 'Public', total: 3, entered: 2 }],
    reasons: [
      { reason: 'unknown', count: 2 },
      { reason: 'stale', count: 1 },
      { reason: 'used', count: 1 },
    ],
  });
  expect(body.gates).toMatchObject([
    { name: 'Porte A', entered: 1, refused: 0 },
    { name: 'Porte B', entered: 1, refused: 4 },
  ]);
  expect(body.rhythm).toHaveLength(24);
  expect(body.rhythm.reduce((s: number, r: any) => s + r.entered, 0)).toBe(2);
  expect(body.last).toHaveLength(6);
  expect(body.last.find((x: any) => x.status === 'used')).toMatchObject({
    gate: 'Porte B',
    place: 'Bloc A, rang 1, siège 1',
  });
  // Ni montant, ni coordonnées, ni code, ni lien secret.
  expect(JSON.stringify(body)).not.toMatch(/Xof|email|phone|token/);
  for (const s of o.seats) expect(JSON.stringify(body)).not.toContain(s.code);

  const stranger = await login('organizer', other.orgId);
  await stranger('get', `/organizer/events/${e.id}/live`).expect(404);
  await mine('get', `/admin/events/${e.id}/live`).expect(403);
  await (
    await login('admin', other.orgId)
  )('get', `/admin/events/${e.id}/live`).expect(403);
  await (
    await login('super_admin', other.orgId)
  )('get', `/admin/events/${e.id}/live`).expect(200);
  await api().get(`/api/organizer/events/${e.id}/live`).expect(401);
});

test('avis : après l’événement, un seul chacun, par ceux qui sont venus', async () => {
  const soon = await show(new Date(Date.now() - 2 * HOUR));
  const early = await buy(soon.id, ['A1-1']);
  expect((await review(early.token)).state).toBe('soon');
  await put(early.token, { rating: 5 }).expect(409);

  const e = await show(new Date(Date.now() - 6 * HOUR));
  const o = await buy(e.id, ['A1-1', 'A1-2']);
  // Aucun billet contrôlé : avoir payé suffit.
  expect(await review(o.token)).toMatchObject({ state: 'open', review: null });
  for (const rating of [0, 6, 2.5, '5', undefined])
    await put(o.token, { rating }).expect(400);
  await put(o.token, { rating: 4, comment: 'x'.repeat(1001) }).expect(400);
  await put(o.token, { rating: 4, comment: '  Très bien  ' }).expect(200);
  await put(o.token, { rating: 2, comment: '' }).expect(200);
  expect((await review(o.token)).review).toMatchObject({
    rating: 2,
    comment: null,
  });
  expect(
    await db
      .select()
      .from(schema.reviews)
      .where(eq(schema.reviews.orderId, o.id)),
  ).toHaveLength(1);

  // Contrôle fait : seul un billet qui a servi compte. Un billet envoyé est à son ami.
  const g = await gate(e.id, 'Porte');
  const absent = await buy(e.id, ['A2-1']);
  const friend = await buy(e.id, ['A3-1', 'A3-2']);
  const [pass] = await db
    .insert(passes)
    .values({
      token: randomUUID(),
      seatId: friend.seats[0].id,
      email: 'ami@x.test',
    })
    .returning();
  await db
    .update(orderSeats)
    .set({ passId: pass.id })
    .where(eq(orderSeats.id, friend.seats[0].id));
  await enter(friend.seats[0].id, g.id);
  await put(absent.token, { rating: 1 }).expect(409);
  expect((await review(friend.token)).state).toBe('absent');
  await put(pass.token, { rating: 5, comment: 'Super <b>soirée</b>' }).expect(
    200,
  );
  await enter(o.seats[0].id, g.id);
  await put(o.token, { rating: 3, comment: 'Bon son' }).expect(200);

  // Non payée : rien.
  const unpaid = await buy(e.id, ['A4-1']);
  await db
    .update(orders)
    .set({ status: 'expired' })
    .where(eq(orders.id, unpaid.id));
  await put(unpaid.token, { rating: 1 }).expect(409);
  await put(randomUUID(), { rating: 1 }).expect(404);

  // Lecture : chacun chez soi, le super admin masque.
  const mine = await login('organizer', e.orgId);
  const stranger = await login('organizer', soon.orgId);
  const boss = await login('super_admin', soon.orgId);
  const { body: seen } = await mine('get', '/organizer/reviews').expect(200);
  expect(seen).toMatchObject({ count: 2, average: 4, total: 2 });
  expect(JSON.stringify(seen)).not.toMatch(/@x\.test|author|token/);
  expect(
    (await stranger('get', `/organizer/reviews?org=${e.orgId}`).expect(200))
      .body.list,
  ).toEqual([]);
  const only = await mine('get', '/organizer/reviews?rating=5').expect(200);
  expect(only.body).toMatchObject({ total: 1, count: 2 });
  const { body: all } = await boss(
    'get',
    `/admin/reviews?event=${e.id}`,
  ).expect(200);
  const five = all.list.find((r: any) => r.rating === 5);
  expect(five.author).toBe('ami@x.test');
  await mine('post', `/admin/reviews/${five.id}/hide`).expect(403);
  await boss('post', `/admin/reviews/${five.id}/hide`).expect(200);
  await boss('post', `/admin/reviews/${randomUUID()}/hide`).expect(404);
  const after = await mine('get', '/organizer/reviews?view=hidden').expect(200);
  expect(after.body).toMatchObject({ count: 1, average: 3, total: 1 });
  expect(after.body.hidden).toBeUndefined();
  // Corrigé par son auteur, un avis masqué le reste.
  await put(pass.token, { rating: 5, comment: 'Encore' }).expect(200);
  const { body: hidden } = await boss(
    'get',
    '/admin/reviews?view=hidden',
  ).expect(200);
  expect(hidden.list).toHaveLength(1);
  await boss('post', `/admin/reviews/${five.id}/show`).expect(200);
  expect((await mine('get', '/organizer/reviews').expect(200)).body.count).toBe(
    2,
  );

  await db
    .update(events)
    .set({
      startsAt: new Date(Date.now() - 61 * 24 * HOUR),
      doorsAt: new Date(Date.now() - 62 * 24 * HOUR),
    })
    .where(eq(events.id, e.id));
  await put(o.token, { rating: 1 }).expect(409);
  expect((await review(o.token)).review.rating).toBe(3);
});

test('l’avis est demandé une seule fois, le lendemain, à ceux qui n’en ont pas donné', async () => {
  // Hier à 20 h, et il est midi : ni la nuit, ni le jour même.
  const noon = new Date();
  noon.setUTCHours(12, 0, 0, 0);
  const yesterday = new Date(noon.getTime() - 16 * HOUR);
  const e = await show(yesterday);
  const a = await buy(e.id, ['A1-1'], 'demande@x.test');
  const b = await buy(e.id, ['A1-2'], 'deja@x.test');
  const old = await show(new Date(noon.getTime() - 5 * 24 * HOUR));
  await buy(old.id, ['A1-1'], 'ancien@x.test');
  const reviews = app.get(ReviewsService);
  const asked = () =>
    boite.mails
      .filter((m) => m.mail === ReviewMail)
      .map((m) => m.to[0].address);
  vi.useFakeTimers({ toFake: ['Date'], now: noon });
  await put(b.token, { rating: 5 }).expect(200);
  vi.setSystemTime(new Date(noon.getTime() - 5 * HOUR)); // 7 h : trop tôt
  await reviews.run();
  expect(asked()).toEqual([]);
  vi.setSystemTime(noon);
  await Promise.all([reviews.run(), reviews.run()]);
  await reviews.run();
  expect(asked()).toEqual(['demande@x.test']);
  expect(boite.mails.find((m) => m.mail === ReviewMail)!.html).toContain(
    `${ORIGIN}/avis/${a.token}`,
  );
});
