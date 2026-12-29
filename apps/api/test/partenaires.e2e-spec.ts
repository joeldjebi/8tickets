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
import { PartnerMail } from '../src/mail/mails-gestion.js';

process.loadEnvFile('.env');
const ORIGIN = 'https://site.test';
const PASSWORD = 'mot-de-passe-test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_partenaires_test');
if (!NAME.endsWith('_partenaires_test'))
  throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const {
  audit,
  checkins,
  events,
  gates,
  orders,
  orderSeats,
  organizations,
  partners,
  refusals,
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

const URL_SCAN = '/api/partenaires/scan';
/** L'app du partenaire : ni cookie, ni origine, seulement sa clé. */
const scan = (key: string, body: object) =>
  request(app.getHttpServer())
    .post(URL_SCAN)
    .set('Authorization', `Bearer ${key}`)
    .send(body);
const open = () => ({
  startsAt: new Date(Date.now() + 3_600_000),
  doorsAt: new Date(Date.now() - 60_000),
});
/** Un événement ouvert et le code d'un billet vendu. */
async function soiree(seats = ['A1-1']) {
  const [org] = await db
    .insert(organizations)
    .values({ name: `structure-${n}` })
    .returning();
  // La vente se ferme au début : on vend avant de rapprocher la date.
  const event = await show(org.id);
  const token = await buy(event.slug, seats, 'client@x.test');
  await db.update(events).set(open()).where(eq(events.id, event.id));
  const [order] = await db.select().from(orders).where(eq(orders.token, token));
  const list = await db
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.orderId, order.id));
  return { org: org.id, event, codes: list.map((s) => s.code!), list };
}
const close = (id: string) =>
  db.update(events).set({ status: 'cancelled' }).where(eq(events.id, id));
let sa: ReturnType<typeof browser>;
beforeAll(async () => {
  sa = await login('patron@x.test');
});
let p = 0;
const linkOf = (m: { html?: string }) =>
  /cle-partenaire\/([\w-]+)/.exec(m.html!)![1];
/** Crée un partenaire et lit sa clé par le lien reçu. */
async function partner(ids: string[] | 'tous') {
  const email = `scan-${++p}@x.test`;
  const { body } = await sa
    .post('/admin/partners', {
      name: `Scan ${p}`,
      contact: 'Awa',
      email,
      allEvents: ids === 'tous',
      events: ids === 'tous' ? [] : ids,
    })
    .expect(201);
  expect(body.sent).toBe(true);
  const token = linkOf((await mail(PartnerMail, email))!);
  const { body: shown } = await site
    .post(`/partner-links/${token}`)
    .expect(200);
  return {
    id: body.list.at(-1).id as string,
    key: shown.key as string,
    token,
    email,
  };
}

test('un partenaire scanne : entre une fois, puis refusé', async () => {
  const s = await soiree(['A1-1', 'A1-2']);
  const other = await soiree(['A1-1']);
  await close(other.event.id);
  const { key, id } = await partner([s.event.id]);
  const { body: ok } = await scan(key, { code: s.codes[0] }).expect(200);
  expect(ok).toEqual({
    entrer: true,
    raison: 'valide',
    message: 'Bienvenue',
    place: expect.any(String),
    categorie: expect.any(String),
    scan: expect.any(String),
  });
  const { body: again } = await scan(key, { code: s.codes[0] }).expect(200);
  expect(again).toMatchObject({ entrer: false, raison: 'deja_utilise' });
  expect(again.message).toMatch(/^Déjà entré à \d\d h \d\d, Scan \d+$/);
  expect(
    (await scan(key, { code: 'nimporte-quoi' }).expect(200)).body,
  ).toMatchObject({ entrer: false, raison: 'inconnu' });
  // Billet d'un autre événement.
  await db
    .update(events)
    .set({ status: 'published' })
    .where(eq(events.id, other.event.id));
  expect(
    (await scan(key, { code: other.codes[0] }).expect(200)).body,
  ).toMatchObject({ entrer: false, raison: 'autre_evenement' });
  await close(other.event.id);
  // Aucune donnée personnelle ne sort.
  expect(JSON.stringify([ok, again])).not.toContain('client');
  // Même suivi que nos agents, mais pas de lien d'agent.
  const { body: live } = await sa.get(`/admin/partners`).expect(200);
  expect(live.list.find((x: any) => x.id === id)).toMatchObject({
    entered: 1,
    refused: 3,
  });
  const boss = await person(`chef-${n}@x.test`, s.org);
  const { body: list } = await boss
    .get(`/organizer/events/${s.event.id}/gates`)
    .expect(200);
  expect(list.gates).toEqual([]);
  const [door] = await db
    .select()
    .from(gates)
    .where(eq(gates.eventId, s.event.id));
  await site.post(`/gate/${door.token}`, { scans: [] }).expect(404);
  await close(s.event.id);
});

test('deux scans au même instant : une seule entrée', async () => {
  const s = await soiree();
  const { key } = await partner([s.event.id]);
  const all = await Promise.all(
    Array.from({ length: 8 }, () => scan(key, { code: s.codes[0] })),
  );
  expect(all.map((r) => r.status)).toEqual(Array(8).fill(200));
  expect(all.filter((r) => r.body.entrer)).toHaveLength(1);
  await close(s.event.id);
});

test('« id » : un renvoi garde sa réponse, un numéro fixe n’ouvre pas deux fois', async () => {
  const s = await soiree(['A1-1', 'A1-2']);
  const { key } = await partner([s.event.id]);
  const go = async (code: string) =>
    (await scan(key, { code, id: '1' }).expect(200)).body.entrer;
  expect(await go(s.codes[0])).toBe(true);
  expect(await go(s.codes[0])).toBe(true);
  // Même numéro, autre billet : c'est un autre scan.
  expect(await go(s.codes[1])).toBe(true);
  await db
    .update(checkins)
    .set({ createdAt: new Date(Date.now() - 61_000) })
    .where(eq(checkins.seatId, s.list[0].id));
  expect(await go(s.codes[0])).toBe(false);
  await close(s.event.id);
});

test('plusieurs événements ouverts, fermés ou interdits', async () => {
  const a = await soiree();
  const b = await soiree();
  const c = await soiree();
  const { key } = await partner([a.event.id, b.event.id]);
  const { body } = await scan(key, { code: a.codes[0] }).expect(409);
  expect(body.evenements.map((e: any) => e.evenement).sort()).toEqual(
    [a.event.slug, b.event.slug].sort(),
  );
  await scan(key, { code: c.codes[0], evenement: c.event.slug }).expect(400);
  expect(
    (await scan(key, { code: a.codes[0], evenement: a.event.slug }).expect(200))
      .body.entrer,
  ).toBe(true);
  // Trop tôt : rien n'est enregistré.
  const later = new Date('2099-01-01T19:00Z');
  await db
    .update(events)
    .set({ doorsAt: later, startsAt: later })
    .where(eq(events.id, b.event.id));
  expect(
    (await scan(key, { code: b.codes[0], evenement: b.event.slug }).expect(200))
      .body,
  ).toMatchObject({ entrer: false, raison: 'pas_ouvert' });
  await close(a.event.id);
  expect((await scan(key, { code: b.codes[0] }).expect(200)).body.raison).toBe(
    'pas_ouvert',
  );
  expect(
    await db.select().from(checkins).where(eq(checkins.seatId, b.list[0].id)),
  ).toEqual([]);
  // « Tous » : l'événement C, jamais choisi, est permis.
  const all = await partner('tous');
  expect(
    (await scan(all.key, { code: c.codes[0] }).expect(200)).body.entrer,
  ).toBe(true);
  await close(b.event.id);
  await close(c.event.id);
});

test('codes de test : seulement avec « essai », et sans rien enregistrer', async () => {
  const s = await soiree();
  const { key } = await partner([s.event.id]);
  const before = await db.select().from(refusals);
  const essai = async (code: string) =>
    (await scan(key, { code, essai: true }).expect(200)).body;
  expect(await essai('TEST-VALIDE')).toMatchObject({
    entrer: true,
    essai: true,
  });
  for (const [code, raison] of [
    ['TEST-DEJA-UTILISE', 'deja_utilise'],
    ['TEST-INCONNU', 'inconnu'],
    ['TEST-AUTRE-EVENEMENT', 'autre_evenement'],
    ['TEST-CODE-PERIME', 'code_perime'],
    ['TEST-AUTRE-TELEPHONE', 'autre_telephone'],
    ['TEST-COPIE', 'copie'],
    ['TEST-PAS-OUVERT', 'pas_ouvert'],
    [s.codes[0], 'essai'],
  ])
    expect(await essai(code)).toMatchObject({ entrer: false, raison });
  expect(await db.select().from(refusals)).toHaveLength(before.length);
  expect(
    await db.select().from(gates).where(eq(gates.eventId, s.event.id)),
  ).toEqual([]);
  expect(
    (await scan(key, { code: 'TEST-VALIDE' }).expect(200)).body,
  ).toMatchObject({ entrer: false, raison: 'inconnu' });
  await close(s.event.id);
});

test('clé absente, coupée, remise, changée', async () => {
  const s = await soiree(['A1-1']);
  const a = await partner([s.event.id]);
  await request(app.getHttpServer())
    .post(URL_SCAN)
    .send({ code: 'x' })
    .expect(401);
  await scan('8t_' + 'a'.repeat(43), { code: 'x' }).expect(401);
  await scan(a.key, {}).expect(400);
  await scan(a.key, { code: 'x'.repeat(201) }).expect(400);
  await sa.post(`/admin/partners/${a.id}/block`, { blocked: true }).expect(200);
  await scan(a.key, { code: 'x' }).expect(403);
  await site.post(`/partner-links/${a.token}`).expect(404);
  await sa.post(`/admin/partners/${a.id}/send`).expect(400);
  await sa
    .post(`/admin/partners/${a.id}/block`, { blocked: false })
    .expect(200);
  await scan(a.key, { code: 'x' }).expect(200);
  await sa.post(`/admin/partners/${a.id}/rotate`).expect(200);
  await scan(a.key, { code: 'x' }).expect(401);
  const fresh = linkOf((await mail(PartnerMail, a.email, 2))!);
  const { body } = await site.post(`/partner-links/${fresh}`).expect(200);
  expect(body.key).not.toBe(a.key);
  await scan(body.key, { code: 'x' }).expect(200);
  await close(s.event.id);
});

test('lien de 48 h : la clé vient après un clic, puis le lien meurt', async () => {
  const s = await soiree();
  const a = await partner([s.event.id]);
  await sa.post(`/admin/partners/${a.id}/send`).expect(200);
  await site.get(`/partner-links/${a.token}`).expect(404);
  const sentMail = (await mail(PartnerMail, a.email, 2))!;
  expect(JSON.stringify(sentMail)).not.toContain(a.key);
  const token = linkOf(sentMail);
  const { body: page } = await site.get(`/partner-links/${token}`).expect(200);
  expect(Object.keys(page).sort()).toEqual(['contact', 'name', 'until']);
  const row = async () =>
    (await db.select().from(partners).where(eq(partners.id, a.id)))[0];
  expect((await row()).linkOpenedAt).toBeNull();
  const left = (await row()).linkExpiresAt!.getTime() - Date.now();
  expect(left / 3_600_000).toBeCloseTo(48, 1);
  await site.post(`/partner-links/${token}`).expect(200, { key: a.key });
  expect((await row()).linkOpenedAt).not.toBeNull();
  // Changer l'adresse ferme le lien de l'ancienne.
  await sa
    .put(`/admin/partners/${a.id}`, {
      name: 'Scan neuf',
      contact: 'Awa',
      email: 'autre@x.test',
      allEvents: false,
      events: [s.event.id],
    })
    .expect(200);
  await site.post(`/partner-links/${token}`).expect(404);
  await sa.post(`/admin/partners/${a.id}/send`).expect(200);
  const last = linkOf((await mail(PartnerMail, 'autre@x.test'))!);
  await db
    .update(partners)
    .set({ linkExpiresAt: new Date(Date.now() - 1000) })
    .where(eq(partners.id, a.id));
  await site.get(`/partner-links/${last}`).expect(404);
  await site.post(`/partner-links/${last}`).expect(404);
  await close(s.event.id);
});

test('la clé reste secrète : liste, base, historique et droits', async () => {
  const s = await soiree();
  const a = await partner([s.event.id]);
  const { text } = await sa.get('/admin/partners').expect(200);
  expect(text).not.toContain(a.key);
  expect(text).not.toMatch(/keyHash|keySealed|linkHash/);
  expect(JSON.stringify(await db.select().from(partners))).not.toContain(a.key);
  await sa
    .post(`/admin/partners/${a.id}/key`, { password: 'faux' })
    .expect(400);
  const shown = await sa
    .post(`/admin/partners/${a.id}/key`, { password: PASSWORD })
    .expect(200);
  expect(shown.body).toEqual({ key: a.key });
  expect(shown.headers['cache-control']).toBe('no-store');
  const log = JSON.stringify(await db.select().from(audit));
  expect(log).toContain('Clé de partenaire affichée');
  expect(log).not.toContain(a.key);
  expect(log).not.toContain(a.token);
  // Réservé au super admin en personne.
  const boss = await person(`orga-${n}@x.test`, s.org);
  const [house] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.name, '8Tickets'));
  const aide = await person(`aide-${n}@x.test`, house.id, 'assistant', 'admin');
  for (const who of [boss, aide]) {
    await who.get('/admin/partners').expect(403);
    await who
      .post(`/admin/partners/${a.id}/key`, { password: PASSWORD })
      .expect(403);
  }
  await sa
    .post('/admin/partners', {
      name: 'Vide',
      contact: 'Awa',
      email: 'v@x.test',
      allEvents: false,
      events: [],
    })
    .expect(400);
  await close(s.event.id);
});

test('historique : filtres, données libres, et rien des autres', async () => {
  const s = await soiree(['A1-1', 'A1-2']);
  const { key } = await partner([s.event.id]);
  const history = (k: string, q = '') =>
    request(app.getHttpServer())
      .get(`/api/partenaires/scans${q}`)
      .set('Authorization', `Bearer ${k}`);
  const data = { agent: 'Awa', porte: { nom: 'Nord', n: 2 } };
  const sent = { code: s.codes[0], id: 'p2-1', data };
  const { body: first } = await scan(key, sent).expect(200);
  const { body: replay } = await scan(key, sent).expect(200);
  // Renvoyé après une coupure : une seule ligne.
  expect(replay).toEqual(first);
  await scan(key, { code: s.codes[0], data: ['x'] }).expect(200);
  await scan(key, { code: 'n’importe quoi' }).expect(200);
  await scan(key, { code: 'TEST-VALIDE', essai: true, data }).expect(200);

  const { body: all } = await history(key).expect(200);
  expect(all).toMatchObject({ total: 3, entres: 1, refuses: 2, pages: 1 });
  expect(all.scans.map((x: { raison: string }) => x.raison)).toEqual([
    'inconnu',
    'deja_utilise',
    'valide',
  ]);
  expect(all.scans[2]).toMatchObject({
    scan: first.scan,
    id: 'p2-1',
    evenement: s.event.slug,
    entrer: true,
    data,
  });
  // Le QR code ouvre la porte : il ne ressort jamais.
  expect(JSON.stringify(all)).not.toContain(s.codes[0]);

  const total = async (q: string) =>
    (await history(key, q).expect(200)).body.total;
  const today = new Date().toISOString().slice(0, 10);
  const json = (v: unknown) => encodeURIComponent(JSON.stringify(v));
  expect(await total('?entrer=false')).toBe(2);
  expect(await total('?raison=valide&categorie=VIP')).toBe(1);
  expect(await total(`?evenement=${s.event.slug}`)).toBe(3);
  expect(await total('?evenement=autre')).toBe(0);
  expect(await total('?id=p2-1')).toBe(1);
  expect(await total(`?du=${today}&au=${today}`)).toBe(3);
  expect(await total('?du=2099-01-01')).toBe(0);
  expect(await total(`?data=${json({ porte: { n: 2 } })}`)).toBe(1);
  expect(await total(`?data=${json({ agent: 'Koffi' })}`)).toBe(0);
  const { body: page } = await history(key, '?parPage=2&page=2').expect(200);
  expect(page).toMatchObject({ total: 3, pages: 2 });
  expect(page.scans).toHaveLength(1);

  for (const q of [
    '?entrer=oui',
    '?raison=x',
    '?du=hier',
    '?du=2026-02-45',
    '?data={',
    '?parPage=500',
  ])
    await history(key, q).expect(400);
  await scan(key, { code: 'x', data: 'a'.repeat(10_001) }).expect(400);
  await scan(key, { code: 'x', data: { a: '\0' } }).expect(400);
  await scan(key, { code: 'x', id: '\0' }).expect(400);
  await history('8t_' + 'x'.repeat(43)).expect(401);
  const other = await partner('tous');
  expect((await history(other.key).expect(200)).body.total).toBe(0);
});
