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
import {
  CancelledMail,
  InvitationMail,
  PasswordChangedMail,
  PayoutMail,
  ResetMail,
} from '../src/mail/mails-gestion.js';

process.loadEnvFile('.env');
const ORIGIN = 'https://site.test';
const PASSWORD = 'mot-de-passe-test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_gestion_test');
if (!NAME.endsWith('_gestion_test')) throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const { events, organizations, orders, payments, ticketTypes, users, venues } =
  schema;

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
/** Achète des places au simulateur et renvoie le jeton de la commande. */
async function buy(slug: string, seats: string[], email?: string) {
  const { body: order } = await site
    .post('/orders', { event: slug, seats })
    .expect(201);
  const { body: start } = await site
    .post(`/orders/${order.token}/pay`, {
      method: 'wave',
      phone: '07 00 00 00 00',
      email,
    })
    .expect(200);
  if (order.totalXof) await settle(start.url);
  return order.token as string;
}
const settle = (url: string) => {
  const ref = new URL(url).searchParams.get('ref');
  return site
    .post(`/payments/simulator/${ref}`, { status: 'success' })
    .expect(200)
    .then(async ({ body }) => {
      const back = new URL(body.url, ORIGIN);
      const token = back.pathname.split('/')[2];
      await site
        .post(`/orders/${token}/confirm`, {
          reference: back.searchParams.get('reference'),
        })
        .expect(200);
    });
};
async function team() {
  const name = `structure-${++n}`;
  const [org] = await db.insert(organizations).values({ name }).returning();
  return {
    org: org.id,
    name,
    owner: await person(`${name}@x.test`, org.id),
    assistant: await person(`a-${name}@x.test`, org.id, 'assistant'),
    accountant: await person(`c-${name}@x.test`, org.id, 'accountant'),
  };
}

test('mot de passe oublié : le code reçu change le mot de passe et ferme les autres connexions', async () => {
  const { owner, name } = await team();
  const email = `${name}@x.test`;
  const unknown = await browser().post('/auth/forgot', {
    email: 'personne@x.test',
  });
  const { body, status } = await browser().post('/auth/forgot', { email });
  expect([unknown.status, Object.keys(unknown.body)]).toEqual([
    status,
    Object.keys(body),
  ]);
  const code = (await mail(ResetMail, email)).subject.slice(0, 6);
  const wrong = code === '000000' ? '111111' : '000000';
  const reset = (c: string, password = 'nouveau-mot-de-passe') =>
    browser().post('/auth/reset', { id: body.id, code: c, password });
  await reset(wrong).expect(400);
  await reset(code, 'court').expect(400);
  const ok = await reset(code).expect(200);
  await reset(code).expect(400);
  await owner.get('/auth/me').expect(401);
  await browser(cookieOf(ok)).get('/auth/me').expect(200);
  await browser()
    .post('/auth/login', { email, password: PASSWORD })
    .expect(401);
  await login(email, 'nouveau-mot-de-passe');
  await mail(PasswordChangedMail, email);
  // Cinq essais, pas un de plus.
  const { body: again } = await browser().post('/auth/forgot', { email });
  const last = (await mail(ResetMail, email, 2)).subject.slice(0, 6);
  const bad = last === '000000' ? '111111' : '000000';
  const essai = (c: string) =>
    browser().post('/auth/reset', {
      id: again.id,
      code: c,
      password: 'encore-un-nouveau',
    });
  for (let i = 0; i < 5; i++) await essai(bad).expect(400);
  await essai(last).expect(400);
});

test('changer son mot de passe demande l’ancien et garde seulement cet appareil', async () => {
  const { owner, name } = await team();
  const other = await login(`${name}@x.test`);
  const password = 'un-autre-mot-de-passe';
  await owner.post('/auth/password', { current: 'faux', password }).expect(400);
  await owner
    .post('/auth/password', { current: PASSWORD, password })
    .expect(200);
  await owner.get('/auth/me').expect(200);
  await other.get('/auth/me').expect(401);
});

test('équipe : invitation, rôles et retrait', async () => {
  const { owner, assistant, accountant, name, org } = await team();
  const event = await show(org);
  await buy(event.slug, ['A1-1']);
  // L'assistant prépare les événements sans voir d'argent.
  const { body: seen } = await assistant
    .get(`/organizer/events/${event.id}`)
    .expect(200);
  expect(seen.sold).toBe(1);
  expect(seen.ticketTypes[0].priceXof).toBe(10000);
  expect(JSON.stringify(seen)).not.toMatch(/revenueXof|netXof|commission/);
  await assistant.get('/organizer/reports/events').expect(200);
  await assistant.get(`/organizer/events/${event.id}/gates`).expect(200);
  for (const path of [
    '/organizer/reports/stats',
    '/organizer/reports/sales',
    '/organizer/reports/export/ventes',
    '/organizer/payouts',
    '/organizer/audit',
    '/team',
    '/admin/events',
  ])
    await assistant.get(path).expect(403);
  // Le comptable lit l'argent et ne change rien.
  const { body: sales } = await accountant
    .get('/organizer/reports/sales')
    .expect(200);
  expect(sales.totals.netXof).toBe(9000);
  await accountant.get('/organizer/payouts').expect(200);
  await accountant
    .post(`/organizer/events/${event.id}/sales`, { open: false })
    .expect(403);
  await accountant.get('/team').expect(403);
  await accountant.get('/organizer/audit').expect(403);

  const email = `neuf-${name}@x.test`;
  await owner
    .post('/team/invitations', { email: `a-${name}@x.test`, access: 'owner' })
    .expect(409);
  const { body: t } = await owner
    .post('/team/invitations', { email, access: 'assistant' })
    .expect(201);
  expect(t.waiting).toHaveLength(1);
  const html = String((await mail(InvitationMail, email)).html);
  const token = html.match(/invitation\/([\w-]+)/)![1];
  const { body: hello } = await site.get(`/invitations/${token}`).expect(200);
  expect(hello).toEqual({ email, access: 'assistant', team: name });
  const joined = await site
    .post(`/invitations/${token}`, { name: 'Neuf', password: PASSWORD })
    .expect(200);
  await site
    .post(`/invitations/${token}`, { name: 'Neuf', password: PASSWORD })
    .expect(404);
  const neuf = browser(cookieOf(joined));
  const { body: me } = await neuf.get('/auth/me').expect(200);
  expect(me).toMatchObject({ access: 'assistant', organizationId: org });

  await owner.put(`/team/${me.id}`, { access: 'accountant' }).expect(200);
  await neuf.get('/organizer/payouts').expect(200);
  // Personne d'une autre structure, ni soi-même.
  const other = await team();
  await other.owner.del(`/team/${me.id}`).expect(404);
  const { body: self } = await owner.get('/auth/me');
  await owner.del(`/team/${self.id}`).expect(400);
  await owner.del(`/team/${me.id}`).expect(200);
  await neuf.get('/auth/me').expect(401);
});

test('équipe 8Tickets : l’assistant valide sans argent, le comptable reverse', async () => {
  const boss = await login('patron@x.test');
  await boss
    .post('/team/invitations', { email: 'chef@x.test', access: 'owner' })
    .expect(400);
  await boss
    .post('/team/invitations', { email: 'compta@x.test', access: 'accountant' })
    .expect(201);
  const html = String((await mail(InvitationMail, 'compta@x.test')).html);
  const token = html.match(/invitation\/([\w-]+)/)![1];
  const compta = browser(
    cookieOf(
      await site
        .post(`/invitations/${token}`, { name: 'Compta', password: PASSWORD })
        .expect(200),
    ),
  );
  await compta.get('/admin/payouts').expect(200);
  await compta.get('/admin/reports/stats').expect(200);
  await compta.get('/admin/payments/refunds').expect(200);
  for (const path of [
    '/admin/payments',
    '/admin/audit',
    '/admin/halls',
    '/team',
  ])
    await compta.get(path).expect(403);
  const { org } = await team();
  const event = await show(org);
  await buy(event.slug, ['A1-1']);
  await compta
    .post(`/admin/events/${event.id}/reject`, { reason: 'Non non' })
    .expect(403);
  const help = await person('aide@x.test', null, 'owner', 'admin');
  await help.get('/admin/payouts').expect(403);
  await help.get('/admin/reports/sales').expect(403);
  const { body } = await help.get(`/admin/events/${event.id}`).expect(200);
  expect(body).not.toHaveProperty('revenueXof');
});

test('reversements : jamais plus que dû, reçu visible des deux côtés, erreur annulable', async () => {
  const boss = await login('patron@x.test');
  const { org, owner, name } = await team();
  const event = await show(org);
  await buy(event.slug, ['A1-1', 'A1-2']);
  const mine = async () => (await owner.get('/organizer/payouts')).body;
  expect((await mine()).totals).toEqual({
    netXof: 18000,
    paidXof: 0,
    dueXof: 18000,
    readyXof: 0,
  });
  const pay = (amountXof: number, reference?: string) =>
    boss.post('/admin/payouts', {
      eventId: event.id,
      amountXof,
      method: 'wave',
      reference,
      paidOn: '2026-01-05',
    });
  await pay(18001).expect(400);
  // Deux clics en même temps : un seul passe.
  const twice = await Promise.all([pay(12000), pay(12000)]);
  expect(twice.map((r) => r.status).sort()).toEqual([201, 400]);
  await pay(1000, 'REF-1').expect(201);
  await pay(1000, 'REF-1').expect(409);
  await owner.post('/admin/payouts', {}).expect(403);
  const now = await mine();
  expect(now.totals).toMatchObject({ paidXof: 13000, dueXof: 5000 });
  expect(now.list[0]).toMatchObject({ event: event.title, by: null });
  await mail(PayoutMail, `${name}@x.test`, 2);
  await mail(PayoutMail, `c-${name}@x.test`, 2);
  expect(
    boite.mails.some(
      (m) => m.mail === PayoutMail && m.to[0].address === `a-${name}@x.test`,
    ),
  ).toBe(false);
  const { id } = now.list[0];
  await owner
    .get(`/organizer/payouts/${id}/receipt`)
    .expect(200)
    .expect('Content-Type', /pdf/);
  const stranger = await team();
  await stranger.owner.get(`/organizer/payouts/${id}/receipt`).expect(404);
  await owner
    .get('/organizer/payouts/export?format=csv')
    .expect(200)
    .expect('Content-Type', /csv/);
  await boss
    .post(`/admin/payouts/${id}/cancel`, { reason: 'Mauvais montant' })
    .expect(200);
  await boss
    .post(`/admin/payouts/${id}/cancel`, { reason: 'Mauvais montant' })
    .expect(409);
  expect((await mine()).totals.dueXof).toBeGreaterThan(5000);
});

test('annuler un événement : billets refusés, clients prévenus, remboursements suivis', async () => {
  const boss = await login('patron@x.test');
  const { org, owner } = await team();
  const event = await show(org);
  const token = await buy(event.slug, ['A1-1'], 'client@x.test');
  const free = await buy(event.slug, ['F1-1'], 'invite@x.test');
  // Celui-ci est parti payer et reviendra trop tard.
  const { body: late } = await site
    .post('/orders', { event: event.slug, seats: ['A1-5'] })
    .expect(201);
  const { body: start } = await site
    .post(`/orders/${late.token}/pay`, { method: 'wave', phone: '0700000001' })
    .expect(200);
  const { body: gates } = await owner
    .post(`/organizer/events/${event.id}/gates`, { name: 'Porte 1' })
    .expect(201);
  const gate = new URL(gates.gates[0].url).pathname.split('/').pop();
  await boss
    .post('/admin/payouts', {
      eventId: event.id,
      amountXof: 4000,
      method: 'virement',
      paidOn: '2026-01-05',
    })
    .expect(201);

  const reason = 'L’artiste est malade, la date est abandonnée.';
  await owner.post(`/admin/events/${event.id}/cancel`, { reason }).expect(403);
  await boss
    .post(`/admin/events/${event.id}/cancel`, { reason: 'x' })
    .expect(400);
  const { body: done } = await boss
    .post(`/admin/events/${event.id}/cancel`, { reason })
    .expect(200);
  expect(done).toEqual({ orders: 2, refundCount: 1, refundXof: 10500 });
  await boss.post(`/admin/events/${event.id}/cancel`, { reason }).expect(404);

  expect(
    (await site.get('/events')).body.some((e: any) => e.slug === event.slug),
  ).toBe(false);
  const { body: page } = await site.get(`/events/${event.slug}`).expect(200);
  expect(page).toMatchObject({ cancelled: reason, salesOpen: false });
  await site
    .post('/orders', { event: event.slug, seats: ['A1-3'] })
    .expect(400);
  await site.get(`/orders/${token}/tickets/pdf`).expect(409);
  await site.post(`/gate/${gate}`, { scans: [] }).expect(404);
  const { body: seen } = await site.get(`/orders/${token}`).expect(200);
  expect(seen).toMatchObject({
    status: 'refund',
    cancelled: reason,
    refund: { amountXof: 10500, done: false },
  });
  expect(seen.seats[0]).not.toHaveProperty('code');
  expect((await site.get(`/orders/${free}`)).body).toMatchObject({
    status: 'cancelled',
    refund: null,
  });
  expect((await mail(CancelledMail, 'client@x.test')).html).toContain(
    'Suivre mon remboursement',
  );
  await mail(CancelledMail, 'invite@x.test');

  // L'argent arrivé après l'annulation est à rendre, pas à garder.
  await settle(start.url);
  expect((await site.get(`/orders/${late.token}`)).body.status).toBe('refund');

  const list = async (view = 'due') =>
    (await boss.get(`/admin/payments/refunds?view=${view}&event=${event.id}`))
      .body;
  const due = await list();
  expect(due).toMatchObject({ count: 2, amountXof: 21000 });
  expect(due.list[0].cancelled).toBe(true);
  await boss
    .get(`/admin/payments/refunds/export?event=${event.id}`)
    .expect(200)
    .expect('Content-Type', /sheet/);
  const ids = due.list.map((r: any) => r.id);
  await boss
    .post('/admin/payments/refunds/done', { ids, reference: 'LOT-1' })
    .expect(200);
  await boss.post('/admin/payments/refunds/done', { ids }).expect(404);
  expect(await list('done')).toMatchObject({ count: 2 });
  expect((await site.get(`/orders/${token}`)).body.refund.done).toBe(true);
  await boss.post(`/admin/payments/refunds/${ids[0]}/undo`).expect(200);
  expect(await list()).toMatchObject({ count: 1 });

  // L'avance déjà versée devient un trop-perçu.
  const { body: money } = await owner.get('/organizer/payouts');
  expect(money.totals.dueXof).toBe(-4000);
  const { body: sum } = await boss.get(`/admin/events/${event.id}/summary`);
  expect(sum).toMatchObject({ orders: 0, toTell: 2, notTold: 0 });
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.eventId, event.id));
  expect(rows.every((o) => o.status === 'cancelled')).toBe(true);
  expect(
    (await db.select().from(payments)).some((p) => p.status === 'succeeded'),
  ).toBe(true); // ceux des autres événements n'ont pas bougé
});

test('plafond des billets sans commission : général, par événement, au super admin seulement', async () => {
  const boss = await login('patron@x.test');
  const { org, owner } = await team();
  const event = await show(org);
  const limit = async () => {
    const { body } = await owner
      .get(`/organizer/events/${event.id}`)
      .expect(200);
    return body.freeLimit;
  };
  expect(await limit()).toBe(100);
  await owner.put('/admin/free-tickets', { max: 5000 }).expect(403);
  await owner
    .put(`/admin/events/${event.id}/free-tickets`, { max: 5000 })
    .expect(403);
  await boss.put('/admin/free-tickets', { max: 50 }).expect(200);
  expect(await limit()).toBe(50);
  const own = `/admin/events/${event.id}/free-tickets`;
  await boss.put(own, { max: 20 }).expect(200);
  expect(await limit()).toBe(20);
  await boss.put(own, { max: null }).expect(200);
  expect(await limit()).toBe(50);
  for (const max of [-1, 1.5, 100_001, 'x'])
    await boss.put(own, { max }).expect(400);
  await boss.put('/admin/free-tickets', { max: null }).expect(400);
  const { body } = await owner.get('/organizer/audit').expect(200);
  expect(body.list[1].changes).toEqual([
    {
      what: 'Billets sans commission',
      before: 'Plafond général',
      after: '20 au plus',
    },
  ]);
});

test('historique : la valeur avant et après, chez le bon organisateur', async () => {
  const boss = await login('patron@x.test');
  const { org, owner, assistant, name } = await team();
  const event = await show(org);
  await boss
    .put(`/admin/events/${event.id}/commission`, { percent: 7.5 })
    .expect(200);
  // Rien ne change : rien n'est noté.
  await boss
    .put(`/admin/events/${event.id}/commission`, { percent: 7.5 })
    .expect(200);
  await assistant
    .post(`/organizer/events/${event.id}/sales`, { open: false })
    .expect(200);
  await boss.put('/admin/commission', { percent: 3 }).expect(200);
  const { body } = await owner.get('/organizer/audit').expect(200);
  expect(body.total).toBe(2);
  expect(body.list[0]).toMatchObject({
    name: `a-${name}`,
    event: event.title,
    changes: [{ what: 'Vente', before: 'Ouverte', after: 'Fermée' }],
  });
  expect(body.list[1]).toMatchObject({
    name: '8Tickets',
    email: null,
    topic: 'commission',
    changes: [{ what: 'Commission', before: '10 %', after: '7,5 %' }],
  });
  const { body: all } = await boss
    .get('/admin/audit?topic=commission')
    .expect(200);
  expect(all.list[0]).toMatchObject({
    name: 'patron',
    orgId: null,
    changes: [{ what: 'Commission par défaut', after: '3 %' }],
  });
  const stranger = await team();
  expect((await stranger.owner.get('/organizer/audit')).body.total).toBe(0);
});
