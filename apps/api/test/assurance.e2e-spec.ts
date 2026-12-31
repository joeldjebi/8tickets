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
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { COLORS, planLibre } from '../src/halls/plan.js';
import { PlanMail } from '../src/mail/mails-gestion.js';
import { InsuranceMail, InsurerMail } from '../src/mail/mails-assurance.js';
import { ResalesService } from '../src/resale/resales.service.js';
import { ClaimsService } from '../src/insurance/claims.service.js';

process.loadEnvFile('.env');
const ORIGIN = 'https://site.test';
const PASSWORD = 'mot-de-passe-test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_assurance_test');
if (!NAME.endsWith('_assurance_test'))
  throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const { events, organizations, ticketTypes, users, resales, claims } = schema;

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
const HOUR = 3_600_000;
let sa: ReturnType<typeof browser>;
let photo: Buffer;
let sweep: () => Promise<void>;
beforeAll(async () => {
  sa = await login('patron@x.test');
  await sa
    .put('/admin/insurance/rules', { on: true, answerHours: 48, keepDays: 30 })
    .expect(200);
  photo = await sharp({
    create: { width: 60, height: 40, channels: 3, background: '#fff' },
  })
    .png()
    .toBuffer();
  sweep = async () => {
    // Un passage est peut-être déjà en cours : le suivant voit tout.
    for (const s of [ResalesService, ClaimsService]) {
      await app.get<{ run(): Promise<void> }>(s).run();
      await app.get<{ run(): Promise<void> }>(s).run();
    }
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

type Browser = ReturnType<typeof browser>;
const DEAL = {
  commissionPercent: 20,
  maxPercent: 10,
  resalePercent: 5,
  organizerPercent: 3,
};
const OFFER = {
  ratePercent: 8,
  minPriceXof: 5000,
  events: [] as string[],
  cases: [
    { code: 'maladie', label: 'Maladie ou blessure', proof: 'Certificat' },
    { code: 'greve', label: 'Grève des bus', proof: 'Attestation' },
  ],
  closeHours: 24,
};
let num = 0;
/** Une compagnie entrée dans son espace par son e-mail, avec son offre. */
async function company(offer = {}) {
  const email = `assurance${++num}@x.test`;
  const { body } = await sa
    .post('/admin/insurers', { name: `Assurance ${num}`, email, ...DEAL })
    .expect(201);
  expect(body.sent).toBe(true);
  const id = body.list.at(-1).id as string;
  const html = (await mail(InsurerMail, email)).html as string;
  // L'adresse à utiliser, et un mot de passe à choisir : aucun ne part par e-mail.
  expect(html).toContain(email);
  expect(html).toContain('Choisir mon mot de passe');
  expect(html).toContain('48 heures');
  const token = /invitation\/([\w-]+)/.exec(html)![1];
  expect((await site.get(`/invitations/${token}`).expect(200)).body).toEqual({
    email,
    access: 'owner',
    team: `Assurance ${num}`,
    insurer: true,
  });
  const me = browser(
    cookieOf(
      await site
        .post(`/invitations/${token}`, { name: 'Marie', password: PASSWORD })
        .expect(200),
    ),
  );
  await me.put('/insurer/offer', { ...OFFER, ...offer }).expect(200);
  return { id, email, me };
}
// Chaque essai commence sans compagnie.
afterEach(() => db.update(schema.insurers).set({ pausedAt: new Date() }));
const quit = (id: string) => sa.put(`/admin/insurers/${id}/on`, { on: false });
const hold = async (slug: string, seats = ['Libre A/1']) =>
  (await site.post('/orders', { event: slug, seats }).expect(201)).body;
const insure = (token: string, on = true) =>
  site.post(`/orders/${token}/insurance`, { on });
async function insured(slug: string, seats = ['Libre A/1']) {
  const { token } = await hold(slug, seats);
  await insure(token).expect(200);
  const email = mailOf();
  const order = await pay(token, email);
  const refs = order.seats.map((s: any) => s.insurance?.ref) as string[];
  return { token: token as string, email, order, refs };
}
function claim(token: string, fields: Record<string, string>, file = photo) {
  let r = request(app.getHttpServer())
    .post(`/api/orders/${token}/claims`)
    .set('Origin', ORIGIN)
    .set('X-Forwarded-For', `10.9.${ip >> 8}.${ip++ & 255}`);
  for (const [k, v] of Object.entries({
    code: 'maladie',
    name: 'Awa Koné',
    ...fields,
  }))
    r = r.field(k, v);
  return file ? r.attach('proof', file, 'certificat.png') : r;
}
const claimsOf = async (me: Browser) =>
  (await me.get('/insurer/claims').expect(200)).body;
const accountsOf = async (me: Browser) =>
  (await me.get('/insurer/overview').expect(200)).body.accounts;
const money = (id: string, body: object) =>
  sa.post(`/admin/insurers/${id}/money`, {
    method: 'virement',
    paidOn: new Date().toISOString().slice(0, 10),
    ...body,
  });
const refunds = async (event: string) =>
  (await sa.get(`/admin/payments/refunds?event=${event}`).expect(200)).body;
const refund = (ids: string[]) =>
  sa.post('/admin/payments/refunds/done', { ids });
const codesOf = async (eventId: string) =>
  db
    .select()
    .from(schema.orderSeats)
    .where(eq(schema.orderSeats.eventId, eventId));

it('assure, rembourse, remet en vente : chacun a sa part, au franc près', async () => {
  const { id, email: contact, me } = await company();
  const event = await soiree(1);
  const { token } = await hold(event.slug);
  const before = await view(token);
  expect(before.totalXof).toBe(10500);
  // Jamais cochée d'avance.
  expect(before.insurance).toMatchObject({
    on: false,
    insurer: 'Assurance 1',
    premiumXof: 800,
    coverXof: 10000,
  });
  const { body: on } = await insure(token).expect(200);
  expect(on).toMatchObject({
    totalXof: 11300,
    feeXof: 500,
    emailRequired: true,
    insurance: { on: true, premiumXof: 800 },
  });
  expect((await insure(token, false).expect(200)).body).toMatchObject({
    totalXof: 10500,
    insurance: { on: false },
  });
  await insure(token).expect(200);
  // Sans e-mail, la compagnie ne pourrait pas répondre.
  await start(token).expect(400);
  // Un changement d'offre ne touche pas une commande déjà assurée.
  await me.put('/insurer/offer', { ...OFFER, ratePercent: 10 }).expect(200);
  const buyer = mailOf();
  const order = await pay(token, buyer);
  const ref = order.seats[0].insurance.ref;
  expect(order).toMatchObject({ status: 'paid', totalXof: 11300 });
  expect(order.seats[0].insurance).toMatchObject({
    state: 'insured',
    canAsk: true,
    amountXof: 10000,
  });

  // L'organisateur n'a rien de l'assurance ; 8Tickets non plus dans ses ventes.
  const due = async () =>
    (await sa.get(`/admin/payouts?org=${event.organizationId}`).expect(200))
      .body.totals.netXof;
  expect(await due()).toBe(9000);
  const { body: sum } = await sa
    .get(`/admin/events/${event.id}/summary`)
    .expect(200);
  expect(JSON.stringify(sum)).toContain('"grossXof":10000');
  expect(await accountsOf(me)).toMatchObject({
    policies: 1,
    premiumsXof: 800,
    commissionXof: 160,
    keptXof: 640,
    dueXof: 0,
  });

  // La demande : un cas couvert, un nom, un justificatif.
  await claim(token, { ref, code: 'autre' }).expect(400);
  await claim(token, { ref }, Buffer.from('bonjour')).expect(400);
  await claim(token, { ref, name: 'A' }).expect(400);
  const { body: asked } = await claim(token, { ref, note: 'Grippe' }).expect(
    200,
  );
  expect(asked.seats[0].insurance).toMatchObject({
    state: 'sent',
    canAsk: false,
  });
  // En attendant, le billet reste valable, mais ne se revend pas.
  expect(asked.seats[0].code).toBeTruthy();
  await claim(token, { ref }).expect(409);
  await mail(InsuranceMail, contact);
  await sweep();
  expect((await mail(PlanMail, buyer)).subject).toBe(
    `Demande envoyée : ${event.slug}`,
  );

  // Le justificatif est chiffré sur le disque, et lu par la compagnie seule.
  const list = await claimsOf(me);
  const { id: claimId } = list.list[0];
  expect(list).toMatchObject({
    totals: { open: 1 },
    list: [{ name: 'Awa Koné', hasFile: true, wouldXof: 9200, note: 'Grippe' }],
  });
  expect(JSON.stringify(list)).not.toContain(buyer);
  const files = await readdir(join(storage, 'claims'));
  expect(files).toHaveLength(1);
  const raw = await readFile(join(storage, 'claims', files[0]));
  await expect(sharp(raw).metadata()).rejects.toThrow();
  const proof = await me.get(`/insurer/claims/${claimId}/proof`).expect(200);
  expect(proof.headers['content-type']).toBe('image/jpeg');
  expect((await sharp(proof.body).metadata()).width).toBe(60);
  await sa.get(`/insurer/claims/${claimId}/proof`).expect(403);
  await site.get(`/insurer/claims/${claimId}/proof`).expect(401);

  await me.post(`/insurer/claims/${claimId}/accept`).expect(200);
  await me.post(`/insurer/claims/${claimId}/accept`).expect(409);
  const after = await view(token);
  expect(after.seats[0].insurance.state).toBe('accepted');
  expect(after.seats[0].code).toBeUndefined();
  await sweep();
  expect((await mail(PlanMail, buyer, 2)).subject).toBe(
    `Demande acceptée : ${event.slug}`,
  );

  // 8Tickets n'avance rien : il manque 9 360 F.
  const todo = await refunds(event.id);
  expect(todo.list).toMatchObject([
    { id: claimId, amountXof: 10000, insurer: 'Assurance 1', missingXof: 9360 },
  ]);
  const short = await refund([claimId]).expect(400);
  expect(short.body.message).toContain('Il manque 9\u00a0360\u00a0F');
  await money(id, { kind: 'payout', amountXof: 1 }).expect(400);
  await money(id, { kind: 'deposit', amountXof: 9360 }).expect(200);
  await refund([claimId]).expect(200);
  await refund([claimId]).expect(404);
  expect(await accountsOf(me)).toMatchObject({ keptXof: 0, dueXof: 0 });
  await sweep();
  expect((await mail(PlanMail, buyer, 3)).subject).toBe(
    '10\u00a0000\u00a0F envoyés',
  );

  // Remis en vente : rien de public sans l'accord du super admin.
  await me.post(`/insurer/claims/${claimId}/resell`).expect(200);
  await me.post(`/insurer/claims/${claimId}/resell`).expect(409);
  const offers = async () =>
    (await site.get(`/events/${event.slug}/resales`).expect(200)).body;
  expect(await offers()).toEqual([]);
  const { body: all } = await sa.get('/admin/resales').expect(200);
  const [sale] = all.list;
  expect(sale).toMatchObject({
    insurer: 'Assurance 1',
    phone: null,
    email: null,
    priceXof: 10000,
    markupXof: 0,
    backXof: 9200,
    organizerXof: 300,
  });
  await sa.post(`/admin/resales/${sale.id}/confirm`).expect(200);
  // La revente entre clients est éteinte : celle-ci n'en dépend pas.
  expect(await offers()).toMatchObject([
    { id: sale.id, feeXof: 0, totalXof: 10000 },
  ]);
  const { body: bought } = await site
    .post(`/events/${event.slug}/resales/${sale.id}/order`)
    .expect(201);
  expect(bought.insurance).toBeUndefined();
  await insure(bought.token).expect(400);
  const fresh = await pay(bought.token);
  expect(fresh.seats[0].code).not.toBe(order.seats[0].code);
  expect(await accountsOf(me)).toMatchObject({
    resoldXof: 9200,
    keptXof: 9200,
  });
  expect(await due()).toBe(9300);
  const { body: end } = await sa.get('/admin/resales').expect(200);
  expect(end.totals).toMatchObject({ sold: 1, earnedXof: 500, toPayXof: 0 });
  // L'ancien client n'a pas à le savoir, ni à être payé deux fois.
  expect((await refunds(event.id)).list).toEqual([]);
  await sweep();
  expect(
    boite.mails.filter((m) => m.to[0].address === buyer && m.mail === PlanMail),
  ).toHaveLength(3);
  // Versé à la compagnie, puis annulé : une erreur se corrige.
  await money(id, { kind: 'payout', amountXof: 9201 }).expect(400);
  const { body: paid } = await money(id, {
    kind: 'payout',
    amountXof: 9200,
  }).expect(200);
  expect(paid.accounts.keptXof).toBe(0);
  await sa
    .post(`/admin/insurers/${id}/money/${paid.moves[0].id}/cancel`)
    .expect(200);
  expect(await accountsOf(me)).toMatchObject({ keptXof: 9200 });
});

it('n’est proposée que là où elle doit l’être', async () => {
  const { id, me } = await company();
  const event = await soiree(3);
  const offered = async (slug: string, seats?: string[]) =>
    (await hold(slug, seats)).insurance;
  // Billet trop peu cher, et panier mélangé : seule la place chère est assurée.
  expect(await offered(event.slug, ['Libre B/1'])).toBeNull();
  expect(await offered(event.slug, ['Libre A/1', 'Libre B/2'])).toMatchObject({
    seats: 1,
    premiumXof: 800,
  });
  // Trois interrupteurs : général, événement, compagnie.
  const rules = (on: boolean) =>
    sa
      .put('/admin/insurance/rules', { on, answerHours: 48, keepDays: 30 })
      .expect(200);
  await rules(false);
  expect(await offered(event.slug, ['Libre A/2'])).toBeNull();
  await rules(true);
  await sa
    .put(`/admin/events/${event.id}/insurance`, { on: false })
    .expect(200);
  expect(await offered(event.slug, ['Libre A/3'])).toBeNull();
  await quit(id).expect(200);
  const other = await soiree(4);
  expect(await offered(other.slug)).toBeNull();
  await sa.put(`/admin/insurers/${id}/on`, { on: true }).expect(200);
  expect(await offered(other.slug, ['Libre A/2'])).not.toBeNull();
  // Trop près de l'événement pour pouvoir demander.
  const soon = await soiree(1, {
    startsAt: new Date(Date.now() + 20 * HOUR),
    doorsAt: new Date(Date.now() + 19 * HOUR),
  });
  expect(await offered(soon.slug)).toBeNull();
  // Celle qui a choisi l'événement passe avant celle qui les couvre tous.
  await company({ events: [other.id], ratePercent: 9 });
  expect(await offered(other.slug, ['Libre A/3'])).toMatchObject({
    insurer: `Assurance ${num}`,
    premiumXof: 900,
  });
  // Le taux est borné par l'accord, qui peut baisser.
  await me.put('/insurer/offer', { ...OFFER, ratePercent: 11 }).expect(400);
  await sa
    .put(`/admin/insurers/${id}`, {
      name: 'Assurance deux',
      email: 'x@x.test',
      ...DEAL,
      maxPercent: 6,
    })
    .expect(200);
  expect((await me.get('/insurer/offer').expect(200)).body).toMatchObject({
    ratePercent: 6,
    maxPercent: 6,
  });
  await sa
    .put(`/admin/insurers/${id}`, {
      name: 'Assurance deux',
      email: 'x@x.test',
      ...DEAL,
      resalePercent: 98,
    })
    .expect(400);
});

it('garde chacun chez soi', async () => {
  const a = await company();
  const event = await soiree(2);
  const { token, refs } = await insured(event.slug);
  await claim(token, { ref: refs[0] }).expect(200);
  const { id } = (await claimsOf(a.me)).list[0];
  const b = await company();
  await b.me.get(`/insurer/claims/${id}/proof`).expect(404);
  await b.me.post(`/insurer/claims/${id}/accept`).expect(404);
  expect((await claimsOf(b.me)).list).toEqual([]);
  // Une compagnie n'entre ni chez le super admin, ni chez les organisateurs.
  for (const path of [
    '/admin/insurance',
    '/admin/resales',
    '/organizer/events',
    '/organizer/payouts',
    '/halls',
  ])
    await a.me.get(path).expect(403);
  const boss = await person('orga@x.test', event.organizationId);
  for (const path of ['/insurer/claims', '/insurer/offer', '/admin/insurance'])
    await boss.get(path).expect(403);
  // L'organisateur ne voit pas le dossier dans son historique.
  await a.me
    .post(`/insurer/claims/${id}/refuse`, { reason: 'Illisible' })
    .expect(200);
  // Son équipe : l'assistant répond aux demandes, sans toucher à l'offre ni à l'argent.
  await a.me
    .post('/team/invitations', { email: 'aide@x.test', access: 'accountant' })
    .expect(400);
  await a.me
    .post('/team/invitations', { email: 'aide@x.test', access: 'assistant' })
    .expect(201);
  expect((await sa.get('/team').expect(200)).body.waiting).toEqual([]);
  const [invite] = boite.mails.filter((m) => m.to[0].address === 'aide@x.test');
  const link = /invitation\/([\w-]+)/.exec(invite.html as string)![1];
  const aide = browser(
    cookieOf(
      await site
        .post(`/invitations/${link}`, { name: 'Aide', password: PASSWORD })
        .expect(200),
    ),
  );
  expect((await claimsOf(aide)).list[0]).toMatchObject({
    status: 'refused',
    priceXof: 10000,
  });
  for (const path of ['/insurer/offer', '/insurer/money', '/team'])
    await aide.get(path).expect(403);
  // Refusé : le billet marche toujours, et le client peut redemander avec un meilleur document.
  const [seat] = (await view(token)).seats;
  expect(seat).toMatchObject({
    code: expect.any(String),
    insurance: { state: 'insured', canAsk: true, reason: 'Illisible' },
  });
  await claim(token, { ref: refs[0] }).expect(200);
  await site
    .post(`/orders/${token}/claims/cancel`, { ref: refs[0] })
    .expect(200);
  const rows = await db.select().from(claims);
  expect(rows.find((c) => c.status === 'cancelled')!.file).toBeNull();
  // Les justificatifs s'effacent tout seuls.
  await db
    .update(claims)
    .set({
      changedAt: new Date(Date.now() - 31 * 24 * HOUR),
      toldAs: 'refused',
    })
    .where(eq(claims.id, id));
  const count = async () => (await readdir(join(storage, 'claims'))).length;
  const was = await count();
  await sweep();
  expect(await count()).toBe(was - 1);
  await a.me.get(`/insurer/claims/${id}/proof`).expect(404);
});

it('événement annulé : le client n’est pas payé deux fois, la compagnie récupère son argent', async () => {
  const { me } = await company();
  const event = await soiree(4);
  const { token, refs } = await insured(event.slug, ['Libre A/1', 'Libre A/2']);
  const alone = await insured(event.slug, ['Libre A/3']);
  expect(await accountsOf(me)).toMatchObject({ premiumsXof: 2400 });
  await claim(token, { ref: refs[0] }).expect(200);
  const claimId = (await claimsOf(me)).list[0].id;
  await me.post(`/insurer/claims/${claimId}/accept`).expect(200);
  await claim(alone.token, { ref: alone.refs[0] }).expect(200);
  await sa
    .post(`/admin/events/${event.id}/cancel`, { reason: 'Salle inondée.' })
    .expect(200);
  // 22 100 payés, moins 10 000 du billet déjà remboursé et ses 800 d'assurance.
  expect(await view(token)).toMatchObject({
    status: 'refund',
    refund: { amountXof: 11300 },
  });
  expect(await view(alone.token)).toMatchObject({
    refund: { amountXof: 11300 },
  });
  const rows = await refunds(event.id);
  expect(rows.amountXof).toBe(11300 + 11300 + 10000);
  // Elle ne garde que l'assurance du billet remboursé, et retrouve le prix de ce billet.
  expect(await accountsOf(me)).toMatchObject({
    policies: 1,
    premiumsXof: 800,
    recoveredXof: 10000,
    keptXof: 10640,
    dueXof: 10000,
  });
  await refund([claimId]).expect(200);
  expect(await accountsOf(me)).toMatchObject({ keptXof: 640, dueXof: 0 });
});

it('suit le prix d’un code promo, et refuse « 1 acheté, 1 offert »', async () => {
  await company();
  const event = await soiree(4);
  const boss = await person('promo@x.test', event.organizationId);
  const code = (body: object) =>
    boss.post(`/organizer/events/${event.id}/promos`, body).expect(201);
  await code({ code: 'MOITIE', percent: 50 });
  await code({ code: 'DEUX', oneFree: true });
  const { token } = await hold(event.slug, ['Libre A/1', 'Libre A/2']);
  await insure(token).expect(200);
  const promo = (c: string) => site.post(`/orders/${token}/promo`, { code: c });
  expect(
    (await promo('MOITIE').expect((r) => expect(r.status).toBeLessThan(300)))
      .body,
  ).toMatchObject({
    totalXof: 10500 + 800,
    insurance: { on: true, premiumXof: 800, coverXof: 10000 },
  });
  expect((await promo('DEUX')).body).toMatchObject({
    totalXof: 10500,
    insurance: null,
  });
  expect((await promo('')).body).toMatchObject({
    totalXof: 20500,
    insurance: { on: false },
  });
});

it('un billet entré ne se rembourse plus ; un billet rendu n’ouvre plus', async () => {
  const { me } = await company();
  const event = await soiree(2);
  const one = await insured(event.slug, ['Libre A/1']);
  const two = await insured(event.slug, ['Libre A/2']);
  await claim(one.token, { ref: one.refs[0] }).expect(200);
  await claim(two.token, { ref: two.refs[0] }).expect(200);
  // La soirée commence.
  await db
    .update(events)
    .set({ startsAt: new Date(Date.now() + HOUR), doorsAt: new Date() })
    .where(eq(events.id, event.id));
  const boss = await person('porte@x.test', event.organizationId);
  await boss
    .post(`/organizer/events/${event.id}/gates`, { name: 'Entrée' })
    .expect(201);
  const [gate] = await db
    .select()
    .from(schema.gates)
    .where(eq(schema.gates.eventId, event.id));
  const seats = await codesOf(event.id);
  const [first, second] = ['Libre A/1', 'Libre A/2'].map((s) =>
    seats.find((x) => x.seat === s)!,
  );
  const { body: phone } = await site
    .post(`/gate/${gate.token}/open`, { pin: gate.pin })
    .expect(200);
  const scan = async (code: string, since?: string) =>
    (
      await site
        .post(`/gate/${gate.token}`, {
          device: phone.device,
          since,
          scans: code
            ? [{ id: randomUUID(), code, at: new Date().toISOString() }]
            : [],
        })
        .expect(200)
    ).body;
  const synced = await scan(first.code);
  expect(synced.results[0].status).toBe('ok');
  expect(synced.tickets).toHaveLength(2);
  const list = (await claimsOf(me)).list as any[];
  const of = (seat: string) => list.find((c) => c.seat === seat).id;
  await me.post(`/insurer/claims/${of('Libre A/1')}/accept`).expect(409);
  await me.post(`/insurer/claims/${of('Libre A/2')}/accept`).expect(200);
  await sweep();
  expect(
    (await claimsOf(me)).list.find((c: any) => c.seat === 'Libre A/1'),
  ).toMatchObject({ status: 'closed' });
  // Le téléphone de la porte l'oublie, et la porte le refuse.
  const next = await scan(second.code, synced.now);
  expect(next.results[0].status).toBe('unknown');
  expect(JSON.stringify(next.removed ?? next)).toContain(
    createHash('sha256').update(second.code).digest('hex'),
  );
  // Trop tard pour le revendre.
  await me.post(`/insurer/claims/${of('Libre A/2')}/resell`).expect(400);
  expect(
    (await codesOf(event.id)).find((s) => s.id === second.id)!.claimedAt,
  ).toBeTruthy();
  const { body: people } = await sa
    .get(`/admin/reports/attendees?event=${event.id}`)
    .expect(200);
  expect(people.list).toHaveLength(1);
  expect(
    await db.select().from(resales).where(eq(resales.eventId, event.id)),
  ).toEqual([]);
});
