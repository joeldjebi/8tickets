import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import request from 'supertest';
import * as schema from '../src/db/schema.js';
import { FindMail, SecurityMail, TicketsMail } from '../src/mail/mails.js';
import { entryMessage, keyName, pack } from '../src/passes/seal.js';
import {
  blocksOf,
  capacities,
  checkPlan,
  COLORS,
  placeLabel,
  entranceOf,
  placesOf,
  sizes,
  type Plan,
  STANDARD_PLAN,
  standardZones,
  type Zones,
} from '../src/halls/plan.js';
// @ts-expect-error module JavaScript du site
import { Hall } from '../../web/src/site/hall.js';

process.loadEnvFile('.env');
process.env.ORDER_FEE_XOF = '500';
const ORIGIN = 'https://site.test';
const base = new URL(process.env.TEST_DATABASE_URL!);
const NAME = base.pathname.slice(1).replace(/_test$/, '_sales_test');
if (!NAME.endsWith('_sales_test')) throw new Error('Base de test attendue.');
base.pathname = `/${NAME}`;
const {
  checkins,
  events,
  gates,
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
let fineo: Server;
let service: { catchUp(): Promise<void> };
/** Faux FineoPay : ce qu'il a reçu et les transactions qu'il connaît. */
const links: { headers: Record<string, any>; body: any }[] = [];
const known = new Map<string, object>();
let down = false;
let storage: string;
const boite = new InMemoryMailTransport();

let google: Server;
const firebase = { sent: [] as any[], fails: false };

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
  // Les ventes se testent sans e-mail ; il a ses propres tests.
  await db.insert(schema.settings).values([
    { key: 'email_required', enabled: false },
    // Les billets renforcés ont leur propre test, plus bas.
    { key: 'ticket_security', enabled: false },
  ]);

  fineo = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (code: number, body: object) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (down) return send(503, { success: false, message: 'panne' });
      if (req.method === 'POST' && req.url === '/checkout-link') {
        links.push({ headers: req.headers, body: JSON.parse(raw) });
        return send(200, {
          success: true,
          data: {
            checkoutLink: `http://${req.headers.host}/pay/${links.length}/checkout`,
          },
        });
      }
      if (req.url === '/transactions')
        return send(200, {
          success: true,
          data: {
            transactions: [...known.values()].reverse().slice(0, 10),
            total: known.size,
          },
        });
      const t = known.get(req.url!.replace('/transactions/', ''));
      return t
        ? send(200, { success: true, data: { transaction: t } })
        : send(404, { success: false, message: 'inconnue' });
    });
  });
  await new Promise<void>((r) => fineo.listen(0, '127.0.0.1', r));
  storage = await mkdtemp(join(tmpdir(), '8tickets-'));
  await mkdir(join(storage, 'covers'));
  await sharp({
    create: { width: 800, height: 800, channels: 3, background: '#0b5c6b' },
  })
    .webp()
    .toFile(join(storage, 'covers/x.webp'));
  const [cle, cert] = [join(storage, 'k.pem'), join(storage, 'c.pem')];
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      cle,
      '-out',
      cert,
      '-days',
      '2',
      '-subj',
      '/CN=Test/UID=pass.test',
    ],
    { stdio: 'ignore' },
  );
  google = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (code: number, body: object) => {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.url === '/jeton')
        return send(200, { access_token: 'passe', expires_in: 3600 });
      if (firebase.fails)
        return send(503, { error: { status: 'UNAVAILABLE' } });
      const { message } = JSON.parse(raw);
      if (message.token.startsWith('parti'))
        return send(404, {
          error: { details: [{ errorCode: 'UNREGISTERED' }] },
        });
      firebase.sent.push({
        auth: req.headers.authorization,
        url: req.url,
        ...message,
      });
      send(200, { name: 'x' });
    });
  });
  await new Promise<void>((r) => google.listen(0, '127.0.0.1', r));
  const chezGoogle = `http://127.0.0.1:${(google.address() as AddressInfo).port}`;
  const compte = join(storage, 'firebase.json');
  await writeFile(
    compte,
    JSON.stringify({
      project_id: 'projet-test',
      client_email: 'a@b.test',
      private_key: await readFile(cle, 'utf8'),
      token_uri: `${chezGoogle}/jeton`,
    }),
  );
  Object.assign(process.env, {
    FCM_URL: chezGoogle,
    FIREBASE_SERVICE_ACCOUNT_PATH: compte,
    APPLE_PASS_TYPE_IDENTIFIER: 'pass.test',
    APPLE_TEAM_IDENTIFIER: 'TEAMTEST00',
    APPLE_PASS_CERT_PATH: cert,
    APPLE_PASS_KEY_PATH: cle,
    APPLE_WWDR_CERT_PATH: cert,
    DATABASE_URL: base.toString(),
    STORAGE_DIR: storage,
    WEB_ORIGIN: ORIGIN,
    PAYMENT_SIMULATOR: 'true',
    FINEOPAY_BASE_URL: `http://127.0.0.1:${(fineo.address() as AddressInfo).port}`,
    FINEOPAY_CHECKOUT_PATH: '/checkout-link',
    FINEOPAY_BUSINESS_CODE: 'business_test',
    FINEOPAY_API_KEY: 'cle_test',
    FINEOPAY_CALLBACK_TOKEN: 'jeton_test',
  });
  const { AppModule } = await import('../src/app.module.js');
  const { setup } = await import('../src/setup.js');
  const { PaymentsService } =
    await import('../src/payments/payments.service.js');
  const mod = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(MailTransport)
    .useValue(boite)
    .compile();
  app = mod.createNestApplication<NestExpressApplication>();
  setup(app);
  await app.init();
  service = app.get(PaymentsService);
}, 30_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  fineo?.close();
  google?.close();
  if (storage) await rm(storage, { recursive: true });
});
beforeEach(() => {
  down = false;
});

const api = () => request(app.getHttpServer());
const binary = (res: any, done: (e: Error | null, b: Buffer) => void) => {
  const parts: Buffer[] = [];
  res.on('data', (c: Buffer) => parts.push(c));
  res.on('end', () => done(null, Buffer.concat(parts)));
};
let ip = 0;
const post = (path: string, body?: object) =>
  api()
    .post(`/api${path}`)
    .set('Origin', ORIGIN)
    // Un visiteur différent à chaque appel, sinon le limiteur d'abus s'en mêle.
    .set('X-Forwarded-For', `10.0.${ip >> 8}.${ip++ & 255}`)
    .send(body ?? {});
let n = 0;
/** Événement publié, dans la salle et avec les catégories voulues. */
async function show(
  prices = [30000, 15000, 8000],
  zones: Zones = standardZones(prices.length),
  plan: Plan = STANDARD_PLAN,
) {
  const slug = `spectacle-${++n}`;
  const [org] = await db
    .insert(organizations)
    .values({ name: slug })
    .returning();
  const [venue] = await db
    .insert(venues)
    .values({ name: slug, commune: 'Cocody', plan, confirmed: true })
    .returning();
  const [event] = await db
    .insert(events)
    .values({
      organizationId: org.id,
      venueId: venue.id,
      plan,
      zones,
      slug,
      title: slug,
      category: 'Concert',
      description: 'Un spectacle.',
      startsAt: new Date('2099-01-01T20:00Z'),
      doorsAt: new Date('2099-01-01T19:00Z'),
      coverFile: 'x.webp',
      coverWidth: 800,
      coverHeight: 800,
      status: 'published',
    })
    .returning();
  const room = capacities(plan, zones, prices.length);
  await db.insert(ticketTypes).values(
    prices.map((priceXof, position) => ({
      eventId: event.id,
      position,
      name: `Cat ${position}`,
      priceXof,
      color: COLORS[position],
      capacity: room[position],
    })),
  );
  return { slug, id: event.id, orgId: org.id };
}
const order = async (event: string, seats: string[], replaces?: string) =>
  (await post('/orders', { event, seats, replaces }).expect(201)).body;
/** Lance un paiement et renvoie ce que FineoPay a reçu. */
async function pay(token: string, app = false) {
  await post(`/orders/${token}/pay`, {
    method: 'wave',
    phone: '07 00 00 00 00',
    ...(app && { app }),
  }).expect(200);
  return links.at(-1)!.body as {
    syncRef: string;
    amount: number;
    callbackUrl: string;
    redirectUrl: string;
  };
}
/** Transaction telle que l'API réelle la renvoie : sans syncRef, avec l'adresse de retour. */
function transaction(link: { redirectUrl: string; amount: number }, over = {}) {
  const reference = `TRX${++n}ABCDEF`;
  known.set(reference, {
    reference,
    amount: link.amount,
    status: 'success',
    direction: 'cashin',
    canal: 'wave',
    fees: 0,
    formValue: {},
    payLink: { title: 'x', inputs: null, redirectUrl: link.redirectUrl },
    ...over,
  });
  return reference;
}
const notify = (link: { callbackUrl: string }, reference: string) =>
  api()
    .post(new URL(link.callbackUrl).pathname)
    .send({ reference, status: 'success' });
const taken = async (slug: string): Promise<string[]> =>
  (await api().get(`/api/events/${slug}/seats`).expect(200)).body.taken;
const status = async (token: string) =>
  (await api().get(`/api/orders/${token}`).expect(200)).body.status;
const expire = (token: string) =>
  db
    .update(orders)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(orders.token, token));

const REAL_HALLS = [
  ['anoumabo', 4000],
  ['parc-expositions', 5000],
  ['palais-des-sports', 3500],
  ['palais-des-sports-concert', 3216],
  ['palais-des-congres', 1988],
] as const;
test('les places du serveur sont exactement celles de la salle 3D du site', () => {
  const site = (options?: object) =>
    (Hall.make(0, options).S as { id: string; cat: number }[])
      .map((s) => `${s.id}=${s.cat}`)
      .sort();
  const server = (plan: Plan, zones: Zones) =>
    placesOf(plan)
      .map((p) => `${p.id}=${zones[p.block][p.row]}`)
      .sort();
  expect(site()).toEqual(server(STANDARD_PLAN, standardZones(3)));
  for (const [file, total] of REAL_HALLS) {
    const plan = checkPlan(
      JSON.parse(readFileSync(`seed/${file}.json`, 'utf8')).plan,
    );
    const places = placesOf(plan);
    const zones: Zones = {};
    for (const p of places) (zones[p.block] ??= [])[p.row] = p.row % 3;
    const list = site({ plan, zones });
    expect(list).toHaveLength(total);
    expect(list).toEqual(server(plan, zones));
  }
});

test.each(['palais-des-sports', 'palais-des-sports-concert'])(
  '%s : aucune place n’en touche une autre',
  (file) => {
    const { plan } = JSON.parse(readFileSync(`seed/${file}.json`, 'utf8'));
    const seats = Hall.make(0, { plan, zones: {} }).S as {
      x: number;
      z: number;
    }[];
    let closest = Infinity;
    seats.forEach((p, i) => {
      for (const q of seats.slice(i + 1))
        closest = Math.min(closest, Math.hypot(p.x - q.x, p.z - q.z));
    });
    // Debout, une personne tous les 12 ; assis, un siège tous les 17.
    expect(closest).toBeGreaterThan(plan.scene === 'concert' ? 11 : 15);
  },
);

test('un plan rendu modifiable à la main garde exactement ses places', () => {
  type Seat = { id: string; x: number; y: number; z: number };
  const plans = [
    STANDARD_PLAN,
    ...REAL_HALLS.map(
      ([file]) => JSON.parse(readFileSync(`seed/${file}.json`, 'utf8')).plan,
    ),
  ] as Plan[];
  for (const plan of plans) {
    const free = checkPlan(Hall.figer(plan));
    expect(blocksOf(free).every((b) => b.pos)).toBe(true);
    const seats = (p: Plan) =>
      (Hall.make(0, { plan: p, zones: {} }).S as Seat[]).sort((a, b) =>
        a.id < b.id ? -1 : 1,
      );
    const [before, after] = [seats(plan), seats(free)];
    expect(after.map((s) => s.id)).toEqual(before.map((s) => s.id));
    const gap = Math.max(
      ...before.map((s, i) =>
        Math.hypot(s.x - after[i].x, s.y - after[i].y, s.z - after[i].z),
      ),
    );
    expect(gap).toBeLessThan(0.5);
  }
  const free = Hall.figer(STANDARD_PLAN);
  delete free.rings[0].blocks[1].pos;
  expect(() => checkPlan(free)).toThrow();
  free.rings[0].blocks[1].pos = { x: 1e9, z: 0, o: 0 };
  expect(() => checkPlan(free)).toThrow();
});

test('sièges retirés : ils manquent partout, les autres gardent leur numéro', async () => {
  const plan = checkPlan({
    rings: [
      { blocks: [{ id: 'A', rows: [4, 3], sans: ['2-1', '1-2', '1-2'] }] },
    ],
  });
  expect(plan.rings[0].blocks[0].sans).toEqual(['1-2', '2-1']);
  const zones: Zones = { A: [0, 1] };
  const ids = ['A1-1', 'A1-3', 'A1-4', 'A2-2', 'A2-3'];
  expect(placesOf(plan).map((p) => p.id)).toEqual(ids);
  const site = Hall.make(0, { plan, zones }).S as { id: string }[];
  expect(site.map((s) => s.id).sort()).toEqual(ids);
  expect(capacities(plan, zones, 2)).toEqual([3, 2]);
  expect(sizes(plan)).toEqual({ seated: 5, standing: 0 });
  for (const sans of [['3-1'], ['1-5'], ['x'], 'x', [1]])
    expect(() =>
      checkPlan({ rings: [{ blocks: [{ id: 'A', rows: [4, 3], sans }] }] }),
    ).toThrow();
  expect(() =>
    checkPlan({ rings: [{ blocks: [{ id: 'A', rows: [1], sans: ['1-1'] }] }] }),
  ).toThrow();
  const { slug } = await show([5000, 9000], zones, plan);
  await post('/orders', { event: slug, seats: ['A1-2'] }).expect(409);
  await order(slug, ['A1-3']);
});

test('Palais des congrès : secteurs, numéros qui se suivent et portes, comme sur le plan de la salle', async () => {
  const input = JSON.parse(
    readFileSync('seed/palais-des-congres.json', 'utf8'),
  ).plan;
  const plan = checkPlan(input);
  expect(plan).toEqual(input);
  // Le détail des sièges par bloc, recopié du plan numéroté.
  const total = Object.fromEntries(
    blocksOf(plan).map((b) => [b.id, b.rows!.reduce((n, x) => n + x, 0)]),
  );
  expect(total).toEqual({
    'B First': 14,
    'C First': 14,
    'A Business': 84,
    'B Business': 272,
    'C Business': 296,
    'D Business': 78,
    'A Premium': 57,
    'B Premium': 97,
    'C Premium': 54,
    'D Premium': 76,
    'E Premium': 119,
    'F Premium': 53,
    'G Premium': 133,
    'H Premium': 256,
    'F Eco': 74,
    'G Eco': 196,
    'H Eco': 115,
  });
  // Dans chaque secteur, chaque numéro de 1 à n existe une seule fois.
  for (const [id, n] of Object.entries(total))
    expect(
      placesOf(plan)
        .filter((p) => p.block === id)
        .map((p) => Number(p.id.split('-')[1])),
    ).toEqual(Array.from({ length: n }, (_, i) => i + 1));
  expect(placeLabel('C Business2-18').text).toBe(
    'Bloc C Business, rang 2, siège 18',
  );
  const zones = Object.fromEntries(
    plan.rings.flatMap((r, k) =>
      r.blocks.map((b) => [b.id, b.rows!.map(() => k)]),
    ),
  );
  const { slug } = await show([50000, 30000, 15000, 5000], zones, plan);
  await order(slug, ['C Business2-18', 'H Eco3-110']);
  await post('/orders', { event: slug, seats: ['C Business2-18'] }).expect(409);
  await post('/orders', { event: slug, seats: ['C Business2-1'] }).expect(409);

  const porte = (p: object) =>
    checkPlan({ ...input, portes: [{ type: 'entree', x: 0, z: 0, ...p }] });
  expect(porte({ nom: ' VIP ', inconnu: 1 }).portes).toEqual([
    { type: 'entree', nom: 'VIP', x: 0, z: 0 },
  ]);
  for (const p of [{ type: 'x' }, { x: 1e9 }, { nom: '<b>' }])
    expect(() => porte(p)).toThrow();
});

test('zone debout : chacun sa place, même en cas de demandes simultanées', async () => {
  const plan: Plan = {
    rings: [
      { blocks: [{ id: 'Fosse', capacity: 10 }] },
      { blocks: [{ id: 'A', rows: [4, 5] }] },
    ],
  };
  const { slug } = await show([5000, 9000], { Fosse: [0], A: [1, -1] }, plan);
  // Cinq acheteurs veulent les deux mêmes places : ils en reçoivent dix différentes.
  const all = await Promise.all(
    Array.from({ length: 5 }, () => order(slug, ['Fosse/1', 'Fosse/2'])),
  );
  const got = all.flatMap((o) => o.seats.map((s: any) => s.id));
  expect(new Set(got).size).toBe(10);
  await post('/orders', { event: slug, seats: ['Fosse/1'] }).expect(409);
  await post('/orders', { event: slug, seats: ['Fosse/11'] }).expect(409);
  await post('/orders', { event: slug, seats: ['A2-1'] }).expect(409); // pas en vente
  expect((await order(slug, ['A1-1'])).totalXof).toBe(9500);
});

test('achat complet : places retenues, page FineoPay, retour vérifié, billets', async () => {
  const { slug } = await show();
  const o = await order(slug, ['C2-3', 'C2-4']);
  expect(o).toMatchObject({ status: 'pending', totalXof: 60500, feeXof: 500 });
  expect(o.expiresIn).toBeGreaterThan(590);
  expect(o.seats[0]).not.toHaveProperty('code');
  expect(await taken(slug)).toEqual(['C2-3', 'C2-4']);

  const link = await pay(o.token);
  expect(links.at(-1)!.headers).toMatchObject({
    businesscode: 'business_test',
    apikey: 'cle_test',
  });
  expect(link).toMatchObject({
    amount: 60500,
    autoRedirect: true,
    redirectUrl: `${ORIGIN}/commande/${o.token}/${link.syncRef}`,
  });
  // Le jeton ne part jamais en clair.
  expect(JSON.stringify(link)).not.toContain('jeton_test');

  const { body } = await post(`/orders/${o.token}/confirm`, {
    reference: transaction(link),
  }).expect(200);
  expect(body.status).toBe('paid');
  // Paiement enregistré ; `received` ne parle que d'un billet reçu d'un ami.
  expect(body.recorded).toBe(true);
  expect(body.received ?? false).toBe(false);
  expect(new Set(body.seats.map((s: any) => s.code)).size).toBe(2);
  expect(body.seats[0].code).toMatch(/^8T[2-9A-HJ-NP-Z]{24}$/);
  expect(body.seats[0].qr).toMatch(/^M0 0h1v1h-1Z/);
});

test('paiement lancé depuis l’app : reconnu par la notification, le retour et la recherche', async () => {
  const { slug } = await show();
  const [a, b, c, vieux] = [
    await order(slug, ['A1-1']),
    await order(slug, ['A1-2']),
    await order(slug, ['B1-1']),
    await order(slug, ['B1-2']),
  ];
  const link = await pay(a.token, true);
  expect(link.redirectUrl).toBe(
    `${ORIGIN}/retour-app/${a.token}/${link.syncRef}`,
  );
  await notify(link, transaction(link)).expect(200);
  expect(await status(a.token)).toBe('paid');

  const retour = await post(`/orders/${b.token}/confirm`, {
    reference: transaction(await pay(b.token, true)),
  }).expect(200);
  expect(retour.body.status).toBe('paid');

  transaction(await pay(c.token, true));
  await service.catchUp();
  expect(await status(c.token)).toBe('paid');

  // Une panne de deux jours, réservation finie : retrouvé au redémarrage.
  const perdu = await pay(vieux.token, true);
  transaction(perdu);
  await expire(vieux.token);
  await db
    .update(payments)
    .set({ createdAt: new Date(Date.now() - 48 * 3600_000) })
    .where(eq(payments.ref, perdu.syncRef));
  await service.catchUp();
  expect(await status(vieux.token)).toBe('expired');
  Object.assign(service, { lookBack: 72 * 3600_000 });
  await service.catchUp();
  expect(await status(vieux.token)).toBe('paid');
});

test('vingt acheteurs en même temps sur la même place : un seul l’obtient', async () => {
  const { slug, id } = await show();
  const res = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      post('/orders', {
        event: slug,
        seats: i % 2 ? ['A1-1', 'A1-2'] : ['A1-2', 'A1-1'],
      }),
    ),
  );
  expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([
    201,
    ...Array(19).fill(409),
  ]);
  const held = await db
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.eventId, id));
  expect(held).toHaveLength(2);
});

test('une réservation abandonnée libère les places', async () => {
  const { slug } = await show();
  const o = await order(slug, ['A1-1']);
  await post('/orders', { event: slug, seats: ['A1-1'] }).expect(409);
  await expire(o.token);
  expect(await taken(slug)).toEqual([]);
  await order(slug, ['A1-1']);
  expect(await status(o.token)).toBe('expired');
  await post(`/orders/${o.token}/pay`, {
    method: 'wave',
    phone: '0700000000',
  }).expect(409);
});

test('changer de places libère les anciennes, sauf si un paiement est parti', async () => {
  const { slug } = await show();
  const a = await order(slug, ['A1-1']);
  const b = await order(slug, ['A1-1', 'A1-2'], a.token);
  await pay(b.token);
  await order(slug, ['B1-1'], b.token);
  expect((await taken(slug)).sort()).toEqual(['A1-1', 'A1-2', 'B1-1']);
});

test('paiement en retard : places rendues si elles sont libres, sinon remboursement', async () => {
  const { slug } = await show();
  const late = await order(slug, ['A1-1']);
  const link = await pay(late.token);
  await expire(late.token);
  await service.catchUp();
  expect(await status(late.token)).toBe('expired');
  await notify(link, transaction(link)).expect(200);
  expect(await status(late.token)).toBe('paid');

  const loser = await order(slug, ['A1-2']);
  const link2 = await pay(loser.token);
  await expire(loser.token);
  const winner = await order(slug, ['A1-2']);
  await notify(link2, transaction(link2)).expect(200);
  expect(await status(loser.token)).toBe('refund');
  expect(await status(winner.token)).toBe('pending');
  const [p] = await db
    .select()
    .from(payments)
    .where(eq(payments.ref, link2.syncRef));
  expect(p.status).toBe('refund_due');
});

test('notifications répétées et simultanées : un seul encaissement ; double paiement signalé', async () => {
  const { slug } = await show();
  const o = await order(slug, ['A1-1']);
  const link = await pay(o.token);
  const reference = transaction(link);
  await Promise.all(
    [...Array(6)]
      .map(() => notify(link, reference).expect(200))
      .concat(post(`/orders/${o.token}/confirm`, { reference }) as any),
  );
  let rows = await db
    .select()
    .from(payments)
    .where(eq(payments.ref, link.syncRef));
  expect(rows.map((r) => r.status)).toEqual(['succeeded']);
  await notify(link, transaction(link)).expect(200);
  rows = await db.select().from(payments).where(eq(payments.ref, link.syncRef));
  expect(rows.map((r) => r.status).sort()).toEqual(['refund_due', 'succeeded']);
  expect(await status(o.token)).toBe('paid');
});

test('fraudes refusées : fausse signature, faux statut, transaction d’un autre, mauvais montant', async () => {
  const { slug } = await show();
  const mine = await order(slug, ['A1-1']);
  const link = await pay(mine.token);
  const other = await order(slug, ['M5-1']);
  const cheap = await pay(other.token);

  const forged = {
    callbackUrl: link.callbackUrl.replace(/[^/]+$/, 'f'.repeat(64)),
  };
  await notify(forged, transaction(link)).expect(404);
  const failed = transaction(link, { status: 'failed' });
  await notify(link, failed).expect(200); // la notification annonce « success »
  expect(await status(mine.token)).toBe('pending');
  await post(`/orders/${mine.token}/confirm`, {
    reference: transaction(cheap),
  }).expect(200);
  expect(await status(mine.token)).toBe('pending');
  await notify(link, transaction(link, { amount: 100 })).expect(200);
  expect(await status(mine.token)).toBe('refund');
});

test('après un échec, l’acheteur peut réessayer', async () => {
  const { slug } = await show();
  const o = await order(slug, ['A1-1']);
  const link = await pay(o.token);
  const { body } = await post(`/orders/${o.token}/confirm`, {
    reference: transaction(link, { status: 'failed' }),
  }).expect(200);
  expect(body).toMatchObject({ status: 'pending', failed: true });
  const again = await pay(o.token);
  await notify(again, transaction(again)).expect(200);
  expect(await status(o.token)).toBe('paid');
});

test('FineoPay en panne : message clair, et la notification est reprise ensuite', async () => {
  const { slug } = await show();
  const o = await order(slug, ['A1-1']);
  const link = await pay(o.token);
  const reference = transaction(link);
  down = true;
  await post(`/orders/${o.token}/pay`, {
    method: 'wave',
    phone: '0700000000',
  }).expect(502);
  await notify(link, reference).expect(200);
  expect(await status(o.token)).toBe('pending');
  down = false;
  await service.catchUp();
  expect(await status(o.token)).toBe('paid');
});

test('ni notification ni retour de l’acheteur : le paiement est retrouvé dans la liste', async () => {
  const { slug } = await show();
  const o = await order(slug, ['A1-1']);
  transaction(await pay(o.token));
  await service.catchUp();
  expect(await status(o.token)).toBe('paid');
});

test('jauge, places inventées, numéro et places gratuites', async () => {
  const { slug } = await show([10000, 5000, 2000], {
    ...standardZones(3),
    A: [0, -1, 0, 0, 0],
  });
  await post('/orders', { event: slug, seats: ['A1-1', 'A1-2'] }).expect(201);
  await post('/orders', { event: slug, seats: ['A2-1'] }).expect(409); // pas en vente
  await post('/orders', { event: slug, seats: ['A9-99'] }).expect(409);
  await post('/orders', { event: slug, seats: ['x'] }).expect(400);
  await post('/orders', {
    event: slug,
    seats: [...Array(9)].map((_, i) => `K1-${i + 1}`),
  }).expect(400);
  const o = await order(slug, ['K1-1']);
  await post(`/orders/${o.token}/pay`, { method: 'wave', phone: '123' }).expect(
    400,
  );
  await post(`/orders/${o.token}/pay`, { method: 'wave' }).expect(400);
  await post(`/orders/${o.token}/pay`, {
    method: 'wave',
    phone: '+225 07 00 00 00 00',
  }).expect(200);

  const free = await show([0]);
  const f = await order(free.slug, ['A1-1']);
  expect(f.totalXof).toBe(0);
  expect(
    (await post(`/orders/${f.token}/pay`, { method: 'wave' }).expect(200)).body
      .url,
  ).toBeNull();
  expect(await status(f.token)).toBe('paid');
});

test('billets : PDF et Apple Wallet, seulement après paiement', async () => {
  const { slug } = await show();
  const o = await order(slug, ['A1-1', 'A1-2']);
  const path = `/api/orders/${o.token}/tickets`;
  await api().get(`${path}/pdf`).expect(409);
  await api().get(`${path}/apple`).expect(409);
  await post(`/orders/${o.token}/tickets/google`).expect(409);
  await api().get('/api/orders/inconnu/tickets/pdf').expect(404);
  transaction(await pay(o.token));
  await service.catchUp();

  const pdf = await api()
    .get(`${path}/pdf`)
    .buffer()
    .parse(binary)
    .expect(200)
    .expect('Content-Type', 'application/pdf');
  expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.body.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(2);

  const lot = await api()
    .get(`${path}/apple`)
    .buffer()
    .parse(binary)
    .expect(200)
    .expect('Content-Type', /pkpasses/);
  const names = lot.body.toString('latin1');
  expect(names.match(/\.pkpass/g).length).toBeGreaterThanOrEqual(2);
});

test('le super admin choisit les prestataires ; un admin simple ne le peut pas', async () => {
  const passwordHash = await argon2.hash('mot-de-passe-test');
  const [house] = await db
    .insert(organizations)
    .values({ name: '8Tickets' })
    .returning();
  await db.insert(users).values([
    {
      email: 'sa@x.test',
      name: 'SA',
      role: 'super_admin',
      passwordHash,
      organizationId: house.id,
    },
    { email: 'admin@x.test', name: 'Admin', role: 'admin', passwordHash },
  ]);
  const login = async (email: string) => {
    const res = await post('/auth/login', {
      email,
      password: 'mot-de-passe-test',
    }).expect(200);
    return request
      .agent(app.getHttpServer())
      .set('Origin', ORIGIN)
      .set('Cookie', res.headers['set-cookie'][0].split(';')[0]);
  };
  const codes = async () =>
    (await api().get('/api/payments/options').expect(200)).body.methods.map(
      (m: any) => `${m.code}:${m.provider}`,
    );
  const [sa, admin] = [await login('sa@x.test'), await login('admin@x.test')];
  await admin.get('/api/admin/payments').expect(403);
  await admin
    .put('/api/admin/payments/providers/fineopay')
    .send({ enabled: false })
    .expect(403);
  await sa.get('/api/admin/events').expect(200);

  expect(await codes()).toEqual([
    'orange:FineoPay',
    'mtn:FineoPay',
    'moov:FineoPay',
    'wave:FineoPay',
    'card:FineoPay',
  ]);
  await sa
    .put('/api/admin/payments/providers/simulator')
    .send({ enabled: true })
    .expect(200);
  await sa
    .put('/api/admin/payments/methods/wave')
    .send({ enabled: true, provider: 'simulator' })
    .expect(200);
  await sa
    .put('/api/admin/payments/methods/moov')
    .send({ enabled: false })
    .expect(200);
  await sa
    .put('/api/admin/payments/methods/card')
    .send({ enabled: true, provider: 'inconnu' })
    .expect(400);
  expect(await codes()).toEqual([
    'orange:FineoPay',
    'mtn:FineoPay',
    'wave:Simulateur',
    'card:FineoPay',
  ]);

  // Achat complet par le second prestataire.
  const { slug } = await show();
  const o = await order(slug, ['A1-1']);
  await post(`/orders/${o.token}/pay`, {
    method: 'moov',
    phone: '0100000000',
  }).expect(400);
  const { body } = await post(`/orders/${o.token}/pay`, {
    method: 'wave',
    phone: '0700000000',
  }).expect(200);
  const ref = new URL(body.url).searchParams.get('ref');
  const back = new URL(
    (
      await post(`/payments/simulator/${ref}`, { status: 'success' }).expect(
        200,
      )
    ).body.url,
  );
  await post(`/orders/${o.token}/confirm`, {
    reference: back.searchParams.get('reference'),
  }).expect(200);
  expect(await status(o.token)).toBe('paid');

  await sa
    .put('/api/admin/payments/providers/fineopay')
    .send({ enabled: false })
    .expect(200);
  await sa
    .put('/api/admin/payments/providers/simulator')
    .send({ enabled: false })
    .expect(200);
  expect(await codes()).toEqual([]);

  const { body: due } = await sa.get('/api/admin/payments/refunds').expect(200);
  expect(due.count).toBeGreaterThan(0);
  await sa
    .post('/api/admin/payments/refunds/done')
    .send({ ids: [due.list[0].id], reference: 'R-1' })
    .expect(200);
  const { body: reste } = await sa
    .get('/api/admin/payments/refunds')
    .expect(200);
  expect(reste.count).toBe(due.count - 1);
  const { body: faits } = await sa
    .get('/api/admin/payments/refunds?view=done')
    .expect(200);
  expect(faits.list[0]).toMatchObject({
    id: due.list[0].id,
    refundReference: 'R-1',
  });
});

test('un événement dont des places sont vendues ne peut plus être retiré', async () => {
  const { slug, orgId, id } = await show();
  await db.insert(users).values({
    email: 'orga@x.test',
    name: 'O',
    organizationId: orgId,
    passwordHash: await argon2.hash('mot-de-passe-test'),
  });
  const res = await post('/auth/login', {
    email: 'orga@x.test',
    password: 'mot-de-passe-test',
  }).expect(200);
  const cookie = res.headers['set-cookie'][0].split(';')[0];
  const o = await order(slug, ['A1-1']);
  await post(`/organizer/events/${id}/withdraw`)
    .set('Cookie', cookie)
    .expect(409);
  await db
    .update(orders)
    .set({ status: 'paid', paidAt: sql`now()` })
    .where(eq(orders.token, o.token));
  await post(`/organizer/events/${id}/withdraw`)
    .set('Cookie', cookie)
    .expect(409);
  const { body } = await api()
    .get('/api/organizer/events')
    .set('Cookie', cookie)
    .expect(200);
  expect(body[0].sold).toBe(1);
});

test('le super admin publie ses événements lui-même et suit les ventes', async () => {
  const login = async (email: string) => {
    const res = await post('/auth/login', {
      email,
      password: 'mot-de-passe-test',
    }).expect(200);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    const call =
      (method: 'get' | 'post' | 'put' | 'delete') =>
      (path: string, body?: object) =>
        request(app.getHttpServer())
          [method](`/api${path}`)
          .set('Origin', ORIGIN)
          .set('Cookie', cookie)
          .send(body);
    return {
      get: call('get'),
      post: call('post'),
      put: call('put'),
      delete: call('delete'),
    };
  };
  const [sa, admin] = [await login('sa@x.test'), await login('admin@x.test')];
  // Le SA tient le catalogue ; un admin simple ne peut pas y toucher.
  const plan: Plan = {
    rings: [
      { blocks: [{ id: 'Fosse', capacity: 50 }] },
      { blocks: [{ id: 'A', rows: [10, 11, 12] }] },
    ],
  };
  const draft = {
    name: 'Salle neuve',
    commune: 'Treichville',
    plan,
    confirmed: false,
  };
  await admin.post('/admin/halls', draft).expect(403);
  const { body: hall } = await sa.post('/admin/halls', draft).expect(201);
  await sa.post('/admin/halls', draft).expect(409); // même nom, même commune
  for (const blocks of [
    [],
    [{ id: 'a', rows: [3] }],
    [{ id: 'A', rows: [0] }],
    [{ id: 'Fosse', capacity: 20_000 }],
    [
      { id: 'A', rows: [3] },
      { id: 'A', rows: [3] },
    ],
  ])
    await sa
      .post('/admin/halls', {
        ...draft,
        name: 'X2',
        plan: { rings: [{ blocks }] },
      })
      .expect(400);

  const { body: e } = await sa
    .post('/organizer/events', {
      title: 'Soirée maison',
      category: 'Concert',
      description: 'Un événement créé par 8Tickets.',
      venueId: hall.id,
      zones: { Fosse: [0], A: [1, 1, 1] },
      startsAt: '2099-05-01T20:00:00Z',
      doorsAt: '2099-05-01T18:30:00Z',
      ticketTypes: [
        { name: 'Debout', priceXof: 5000, color: '#E31837' },
        { name: 'Assis', priceXof: 9000, color: '#FFFFFF' },
      ],
    })
    .expect(201);
  expect(e.organization).toBe('8Tickets');
  // Le brouillon n'est visible que de lui.
  await sa.get(`/admin/events/${e.id}`).expect(200);
  await admin.get(`/admin/events/${e.id}`).expect(404);
  await sa.post(`/organizer/events/${e.id}/submit`).expect(400); // pas d'affiche
  await db
    .update(events)
    .set({ coverFile: 'x.webp', coverWidth: 800, coverHeight: 800 })
    .where(eq(events.id, e.id));
  // Plan pas encore vérifié : on ne vend rien.
  await sa.post(`/organizer/events/${e.id}/submit`).expect(400);
  // Plan corrigé après coup : l'événement doit être revu.
  const fixed = {
    rings: [plan.rings[0], { blocks: [{ id: 'A', rows: [10, 11, 13] }] }],
  };
  await sa
    .put(`/admin/halls/${hall.id}`, { ...draft, plan: fixed, confirmed: true })
    .expect(200);
  await sa.post(`/organizer/events/${e.id}/submit`).expect(400);
  await sa
    .put(`/admin/halls/${hall.id}`, { ...draft, confirmed: true })
    .expect(200);
  const { body: online } = await sa
    .post(`/organizer/events/${e.id}/submit`)
    .expect(200);
  expect(online.status).toBe('published');
  expect(online.ticketTypes.map((t: any) => t.capacity)).toEqual([50, 33]);
  // Une porte ajoutée à la salle apparaît aussi sur l'événement déjà en vente.
  const portes = [{ type: 'entree' as const, nom: 'VIP', x: 300, z: 200 }];
  const portesDe = async () =>
    (await db.select().from(events).where(eq(events.id, e.id)))[0].plan.portes;
  await sa
    .put(`/admin/halls/${hall.id}`, {
      ...draft,
      plan: { ...plan, portes },
      confirmed: true,
    })
    .expect(200);
  expect(await portesDe()).toEqual(portes);
  await sa
    .put(`/admin/halls/${hall.id}`, { ...draft, confirmed: true })
    .expect(200);
  expect(await portesDe()).toBeUndefined();
  await sa.delete(`/admin/halls/${hall.id}`).expect(409);
  await sa.post(`/admin/halls/${hall.id}/hide`).expect(409); // événement à venir
  // Une salle masquée quitte le choix des organisateurs, pas le catalogue.
  const { body: spare } = await sa
    .post('/admin/halls', { ...draft, name: 'Salle à masquer' })
    .expect(201);
  const listed = async (path: string) =>
    (await sa.get(path).expect(200)).body.some((h: any) => h.id === spare.id);
  expect(await listed('/halls')).toBe(true);
  await admin.post(`/admin/halls/${spare.id}/hide`).expect(403);
  await sa.post(`/admin/halls/${spare.id}/hide`).expect(200);
  expect(await listed('/halls')).toBe(false);
  await sa.get(`/admin/halls/${spare.id}`).expect(200);
  await sa.post(`/admin/halls/${spare.id}/show`).expect(200);
  expect(await listed('/halls')).toBe(true);
  // Photo de repère : réservée au super admin, effacée avec la salle.
  const url = `/admin/halls/${spare.id}/photo`;
  const jpeg = await sharp({
    create: { width: 1600, height: 400, channels: 3, background: '#a33' },
  })
    .jpeg()
    .toBuffer();
  const upload = (a: any, file: Buffer) =>
    a.post(url).attach('photo', file, 'a.jpg');
  await sa.get(url).expect(404);
  await upload(sa, Buffer.from('<svg/>')).expect(400);
  await upload(admin, jpeg).expect(403);
  const { body: first } = await upload(sa, jpeg).expect(200);
  await sa.get(url).expect(200).expect('Content-Type', /webp/);
  await admin.get(url).expect(403);
  const { body: second } = await upload(sa, jpeg).expect(200);
  const { body: seen } = await sa.get('/halls').expect(200);
  expect(JSON.stringify(seen)).not.toContain(second.photo);
  await sa.delete(url).expect(200);
  await sa.get(url).expect(404);
  const { body: last } = await upload(sa, jpeg).expect(200);
  await sa.delete(`/admin/halls/${spare.id}`).expect(200);
  for (const { photo } of [first, second, last])
    expect(existsSync(join(storage, 'halls', photo))).toBe(false);

  // Deux fiches du même bâtiment : l'alerte du même jour les relie.
  const alerts = async () =>
    (await sa.get(`/admin/events/${e.id}`).expect(200)).body.sameDay;
  const twin = await show([5000, 9000], { Fosse: [0], A: [1, 1, 1] }, plan);
  const [{ venueId: twinHall }] = await db
    .update(events)
    .set({ startsAt: new Date('2099-05-01T15:00Z') })
    .where(eq(events.id, twin.id))
    .returning();
  expect(await alerts()).toEqual([]);
  const link = (sameAs?: string | null) =>
    sa.put(`/admin/halls/${hall.id}`, { ...draft, confirmed: true, sameAs });
  await link(twinHall).expect(200);
  expect(await alerts()).toEqual([
    { title: twin.slug, organization: twin.slug, hall: twin.slug },
  ]);
  await link().expect(200); // champ absent : le lien reste
  expect(await alerts()).toHaveLength(1);
  await link(null).expect(200);
  expect(await alerts()).toEqual([]);
  await link(hall.id).expect(400);

  const { body: all } = await sa.get('/admin/events').expect(200);
  expect(all.find((x: any) => x.id === e.id).mine).toBe(true);
  const other = all.find((x: any) => !x.mine && x.sold > 0);
  expect(other.ticketTypes.reduce((n: number, t: any) => n + t.sold, 0)).toBe(
    other.sold,
  );
  await sa.get(`/organizer/events/${other.id}`).expect(404);

  const paid = await db.select().from(orders).where(eq(orders.status, 'paid'));
  const { body: o } = await sa.get('/admin/reports/stats?days=30').expect(200);
  expect(o.totals.orders).toBe(paid.length);
  expect(o.totals.totalXof).toBe(paid.reduce((n, p) => n + p.totalXof, 0));
  expect(o.series).toHaveLength(30);
  expect(o.series.at(-1).orders).toBe(paid.length);
  expect(o.previous.orders).toBe(0);
  expect(o.hours).toHaveLength(24);

  const { body: sales } = await sa.get('/admin/reports/sales').expect(200);
  expect(sales.list).toHaveLength(Math.min(paid.length, 40));
  expect(sales.totals.orders).toBe(paid.length);
  const phone = sales.list.find((s: any) => s.phone).phone;
  const { body: found } = await sa
    .get(`/admin/reports/sales?q=${encodeURIComponent(phone)}`)
    .expect(200);
  expect(found.list.length).toBeGreaterThan(0);
  expect(found.list.every((s: any) => s.phone === phone)).toBe(true);
  const none = await sa.get('/admin/reports/sales?q=%25').expect(200);
  expect(none.body.list).toEqual([]);
  const { body: orgs } = await sa.get('/admin/reports/organizers').expect(200);
  expect(orgs.list[0]).toMatchObject({
    name: '8Tickets',
    house: true,
    online: 1,
  });
  expect(JSON.stringify([orgs, sales])).not.toMatch(/token|argon2/);
  for (const path of [
    'stats',
    'sales',
    'buyers',
    'organizers',
    'export/ventes',
  ])
    await admin.get(`/admin/reports/${path}`).expect(403);
  await admin.get('/admin/reports/events').expect(200);
});

test('contrôle à l’entrée : un billet n’ouvre qu’une fois, même hors connexion', async () => {
  const e = await show(),
    autre = await show();
  const soon = (h: number) => new Date(Date.now() + h * 3_600_000);
  const buy = async (slug: string, seats: string[]) => {
    const o = await order(slug, seats);
    await db
      .update(orders)
      .set({ status: 'paid', paidAt: new Date() })
      .where(eq(orders.token, o.token));
    const { body } = await api().get(`/api/orders/${o.token}`).expect(200);
    return { token: o.token, codes: body.seats.map((s: any) => s.code) };
  };
  const a = await buy(e.slug, ['A1-1', 'A1-2', 'A1-3']),
    b = await buy(autre.slug, ['A1-1']);
  const pending = await order(e.slug, ['A2-1']);
  const [held] = await db
    .select({ code: orderSeats.code })
    .from(orderSeats)
    .innerJoin(orders, eq(orders.id, orderSeats.orderId))
    .where(eq(orders.token, pending.token));

  // L'organisateur crée les accès ; un autre organisateur n'y touche pas.
  const login = async (email: string, organizationId: string) => {
    await db.insert(users).values({
      email,
      name: email,
      organizationId,
      passwordHash: await argon2.hash('motdepasse-long'),
    });
    const res = await post('/auth/login', {
      email,
      password: 'motdepasse-long',
    }).expect(200);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    return (method: 'get' | 'post' | 'delete', path = '', body?: object) =>
      api()
        [method](`/api/organizer/events/${e.id}/gates${path}`)
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .send(body);
  };
  const mine = await login('porte@x.test', e.orgId),
    other = await login('autre-porte@x.test', autre.orgId);
  await other('get').expect(404);
  await other('post', '', { name: 'Porte X' }).expect(404);
  await mine('post', '', { name: 'Porte A' }).expect(201);
  const { body: made } = await mine('post', '', { name: 'Porte B' }).expect(
    201,
  );
  expect(made).toMatchObject({ total: 3, entered: 0, refused: 0 });
  const [A, B] = made.gates.map((g: any) => g.url.split('/').pop());
  expect(made.gates[0].url).toBe(`${ORIGIN}/controle/${A}`);

  const scan = (code: string, at = new Date()) => ({
    id: randomUUID(),
    code,
    at: at.toISOString(),
  });
  // Le code personnel attache l'accès à un seul téléphone.
  await post(`/gate/${A}`, { scans: [] }).expect(403);
  await post(`/gate/${A}/open`, { pin: '12' }).expect(400);
  const devices: Record<string, string> = {};
  for (const [i, gate] of [A, B].entries()) {
    const { pin } = made.gates[i];
    const wrong = pin === '0000' ? '1111' : '0000';
    await post(`/gate/${gate}/open`, { pin: wrong }).expect(400);
    devices[gate] = (
      await post(`/gate/${gate}/open`, { pin }).expect(200)
    ).body.device;
    const { body: twice } = await post(`/gate/${gate}/open`, { pin }).expect(
      403,
    );
    expect(twice.reason).toBe('ailleurs');
  }
  await post(`/gate/${A}`, { scans: [], device: devices[B] }).expect(403);
  const sync = async (gate: string, scans: object[] = [], since?: string) =>
    (
      await post(`/gate/${gate}`, {
        scans,
        since,
        device: devices[gate],
      }).expect(200)
    ).body;

  // Avant le jour J : on s'entraîne, rien n'est enregistré.
  const first = await sync(A, [scan(a.codes[0])]);
  expect(first).toMatchObject({ isOpen: false, gate: 'Porte A', entries: [] });
  expect(first.results[0]).toMatchObject({
    status: 'essai',
    place: 'Bloc A, rang 1, siège 1',
  });
  expect(await db.select().from(checkins)).toHaveLength(0);
  // Le téléphone reçoit des empreintes, jamais les codes ni les places non payées.
  expect(first.tickets).toHaveLength(3);
  for (const code of [...a.codes, held.code])
    expect(JSON.stringify(first)).not.toContain(code);

  await db
    .update(events)
    .set({ startsAt: soon(1), doorsAt: soon(0) })
    .where(eq(events.id, e.id));
  // Deux agents, le même billet, au même instant.
  const both = await Promise.all([
    sync(A, [scan(a.codes[0])]),
    sync(B, [scan(a.codes[0])]),
  ]);
  expect(both.map((r) => r.results[0].status).sort()).toEqual(['ok', 'used']);
  const refused = both.find((r) => r.results[0].status === 'used')!;
  expect(refused.results[0].gate).toMatch(/^Porte [AB]$/);

  // Réponse perdue : le téléphone renvoie le même scan, l'entrée reste valable.
  const again = scan(a.codes[1], soon(-0.5));
  expect((await sync(A, [again])).results[0].status).toBe('ok');
  expect((await sync(A, [again])).results[0].status).toBe('ok');
  // Scanné hors connexion à l'autre porte : signalé au retour du réseau.
  expect((await sync(B, [scan(a.codes[1])])).results[0]).toMatchObject({
    status: 'used',
    gate: 'Porte A',
    usedAt: again.at,
  });

  const bad = await sync(A, [
    scan(b.codes[0]),
    scan(held.code),
    scan('n’importe quoi'),
  ]);
  expect(bad.results.map((r: any) => r.status)).toEqual([
    'other',
    'unknown',
    'unknown',
  ]);
  await post(`/gate/${A}`, { scans: [{ id: 'x', code: 'y', at: 'z' }] }).expect(
    400,
  );

  // Mise à jour partielle : seulement ce qui a changé.
  await db.update(orders).set({ paidAt: soon(-2) });
  await db.update(checkins).set({ createdAt: soon(-2) });
  const later = await sync(B, [scan(a.codes[2])], new Date().toISOString());
  expect(later.tickets).toEqual([]);
  expect(later.entries).toHaveLength(1);

  // L'acheteur voit que son billet a servi.
  const { body: screen } = await api()
    .get(`/api/orders/${a.token}/tickets/screen`)
    .expect(200);
  expect(screen.tickets).toHaveLength(3);
  expect(screen.tickets[1].usedAt).toBe(again.at);
  await api().get(`/api/orders/${pending.token}/tickets/screen`).expect(409);

  const { body: end } = await mine('get').expect(200);
  expect(end).toMatchObject({ total: 3, entered: 3, refused: 5 });
  const { body: cut } = await mine('delete', `/${end.gates[0].id}`).expect(200);
  expect(cut).toMatchObject({ entered: 3 });
  expect(cut.gates).toHaveLength(1);
  await post(`/gate/${A}`, { scans: [] }).expect(404);
  expect(await db.select().from(gates)).toHaveLength(2);
});

test('vente fermée et places non numérotées, de la création au billet', async () => {
  const passwordHash = await argon2.hash('mot-de-passe-test');
  const [org, other] = await db
    .insert(organizations)
    .values([{ name: 'Plage' }, { name: 'Voisin' }])
    .returning();
  await db.insert(users).values([
    { email: 'plage@x.test', name: 'P', organizationId: org.id, passwordHash },
    {
      email: 'voisin@x.test',
      name: 'V',
      organizationId: other.id,
      passwordHash,
    },
  ]);
  const login = async (email: string) => {
    const res = await post('/auth/login', {
      email,
      password: 'mot-de-passe-test',
    }).expect(200);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    return (path: string, body: object = {}) =>
      post(path, body).set('Cookie', cookie);
  };
  await db.insert(users).values({
    email: 'patron@x.test',
    name: 'SA',
    role: 'super_admin',
    organizationId: org.id,
    passwordHash,
  });
  const [mine, theirs, admin] = [
    await login('plage@x.test'),
    await login('voisin@x.test'),
    await login('admin@x.test'),
  ];
  const type = (
    name: string,
    priceXof: number,
    k: number,
    capacity?: number,
  ) => ({
    name,
    priceXof,
    color: COLORS[k],
    capacity,
  });
  const dto = {
    title: 'Fête de la plage',
    category: 'Festival',
    description: 'Une fête au bord de la mer.',
    startsAt: '2099-02-01T20:00:00Z',
    doorsAt: '2099-02-01T18:00:00Z',
    freeSeating: true,
    place: { name: 'Plage de Bassam', commune: 'Grand-Bassam' },
    ticketTypes: [type('VIP', 5000, 0, 3), type('Pelouse', 2000, 1, 40000)],
  };
  for (const bad of [
    { place: undefined },
    { place: { name: 'Plage de Bassam', commune: '' } },
    { ticketTypes: [type('VIP', 5000, 0)] },
    { ticketTypes: [type('VIP', 5000, 0, 0)] },
    { ticketTypes: [type('A', 1, 0, 40000), type('B', 1, 1, 40000)] },
    { freeSeating: false }, // sur plan, il faut une salle du catalogue
  ])
    await mine('/organizer/events', { ...dto, ...bad }).expect(400);
  const { body: made } = await mine('/organizer/events', dto).expect(201);
  expect(made).toMatchObject({
    venueId: null,
    venueName: 'Plage de Bassam',
    commune: 'Grand-Bassam',
    hallConfirmed: true,
    hallUnchanged: true,
  });
  await db
    .update(events)
    .set({ coverFile: 'x.webp', coverWidth: 800, coverHeight: 800 })
    .where(eq(events.id, made.id));
  await mine(`/organizer/events/${made.id}/sales`, { open: false }).expect(404);
  await mine(`/organizer/events/${made.id}/submit`).expect(200);
  await admin(`/admin/events/${made.id}/publish`).expect(200);

  // Seuls l'organisateur et l'administration règlent la vente.
  await post(`/organizer/events/${made.id}/sales`, { open: false }).expect(401);
  await theirs(`/organizer/events/${made.id}/sales`, { open: false }).expect(
    404,
  );
  await theirs(`/admin/events/${made.id}/sales`, { open: false }).expect(403);
  await mine(`/organizer/events/${made.id}/sales`, { open: 'non' }).expect(400);
  await mine(`/organizer/events/${made.id}/sales`, { open: false }).expect(200);
  const view = async () =>
    (await api().get(`/api/events/${made.slug}`).expect(200)).body;
  expect(await view()).toMatchObject({ salesOpen: false });
  const want = { event: made.slug, seats: ['Libre A/1', 'Libre A/2'] };
  const { body: closed } = await post('/orders', want).expect(400);
  expect(closed.message).toMatch(/vente n’est pas ouverte/);
  await admin(`/admin/events/${made.id}/sales`, { open: true }).expect(200);
  expect(await view()).toMatchObject({
    salesOpen: true,
    salesOpenAt: null,
    stock: 'many',
    featured: false,
  });

  // Ouverture programmée : fermée jusqu'à la date, ouverte ensuite sans rien faire.
  const plan = (opensAt: string, status = 200) =>
    mine(`/organizer/events/${made.id}/sales`, { open: false, opensAt }).expect(
      status,
    );
  await plan('2020-01-01T10:00:00.000Z', 400);
  await plan(new Date(Date.parse(made.startsAt) + 1000).toISOString(), 400);
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  await plan(soon);
  expect(await view()).toMatchObject({ salesOpen: false, salesOpenAt: soon });
  await post('/orders', want).expect(400);
  await db
    .update(events)
    .set({ salesOpenAt: new Date(Date.now() - 1000) })
    .where(eq(events.id, made.id));
  expect(await view()).toMatchObject({ salesOpen: true, salesOpenAt: null });

  // Plusieurs événements à la une, choisis par le super admin.
  const [rival] = await db
    .select()
    .from(events)
    .where(and(eq(events.status, 'published'), ne(events.id, made.id)))
    .limit(1);
  await db
    .update(events)
    .set({ featured: true })
    .where(eq(events.id, rival.id));
  const patron = await login('patron@x.test');
  await admin(`/admin/events/${made.id}/featured`, { featured: true }).expect(
    403,
  );
  await patron(`/admin/events/${made.id}/featured`, { featured: true }).expect(
    200,
  );
  expect(
    await db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.featured, true))
      .orderBy(events.id),
  ).toEqual([made.id, rival.id].sort().map((id) => ({ id })));
  await patron(`/admin/events/${made.id}/featured`, { featured: false }).expect(
    200,
  );

  // Deux acheteurs demandent les mêmes numéros au même instant ; il ne reste que trois places.
  const both = await Promise.all([
    post('/orders', want),
    post('/orders', want),
  ]);
  expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  await order(made.slug, ['Libre A/1']);
  const { body: seats } = await api()
    .get(`/api/events/${made.slug}/seats`)
    .expect(200);
  expect(seats).toEqual({
    taken: [],
    left: { 'Libre A': 0, 'Libre B': 40000 },
  });

  // Billet : la catégorie et « Placement libre », jamais de numéro interne.
  const o = await order(made.slug, ['Libre B/1', 'Libre B/2']);
  await db
    .update(orders)
    .set({ status: 'paid', paidAt: sql`now()` })
    .where(eq(orders.token, o.token));
  const { body: screen } = await api()
    .get(`/api/orders/${o.token}/tickets/screen`)
    .expect(200);
  expect(screen.tickets).toHaveLength(2);
  expect(JSON.stringify(screen)).toContain('Placement libre');
  expect(JSON.stringify(screen)).toContain('Plage de Bassam');
  expect(JSON.stringify(screen)).not.toContain('Libre B');
  await api().get(`/api/orders/${o.token}/tickets/pdf`).expect(200);
  await api().get(`/api/orders/${o.token}/tickets/apple`).expect(200);

  expect(() =>
    checkPlan({ rings: [{ blocks: [{ id: 'Libre A', capacity: 5 }] }] }),
  ).toThrow(/autre nom/);
});

/** Commande gratuite, payée tout de suite. */
async function gratuit(who: { phone?: string; email?: string }, slug?: string) {
  const event = slug ?? (await show([0])).slug;
  const o = await order(event, [`K1-${++place}`]);
  await post(`/orders/${o.token}/pay`, { method: 'wave', ...who }).expect(200);
  return o.token as string;
}
let place = 0;
const mails = async (mail: unknown, to: string, n = 1) => {
  await expect
    .poll(
      () =>
        boite.mails.filter((m) => m.mail === mail && m.to[0].address === to)
          .length,
    )
    .toBe(n);
  return boite.mails.filter((m) => m.mail === mail && m.to[0].address === to);
};
const codeOf = (m: { subject: string }) => m.subject.slice(0, 6);

test('e-mail à l’achat : exigé par défaut, réglable en général et par événement', async () => {
  // Remet les moyens de paiement comme au départ.
  await db.delete(schema.paymentProviders);
  await db.delete(schema.paymentMethods);
  const { slug, id, orgId } = await show([10000]);
  const passwordHash = await argon2.hash('mot-de-passe-test');
  await db.insert(users).values(
    (['super_admin', 'admin'] as const).map((role) => ({
      email: `${role}@mail.test`,
      name: role,
      role,
      organizationId: orgId,
      passwordHash,
    })),
  );
  const session = async (email: string) => {
    const res = await post('/auth/login', {
      email,
      password: 'mot-de-passe-test',
    }).expect(200);
    return request
      .agent(app.getHttpServer())
      .set('Origin', ORIGIN)
      .set('Cookie', res.headers['set-cookie'][0].split(';')[0]);
  };
  const o = await order(slug, ['A1-1']);
  expect(o.emailRequired).toBe(false);
  const sa = await session('super_admin@mail.test');
  const admin = await session('admin@mail.test');
  await admin
    .put('/api/admin/payments/email')
    .send({ required: true })
    .expect(403);
  await admin
    .post(`/api/admin/events/${id}/email`)
    .send({ required: false })
    .expect(403);
  expect(
    (
      await sa
        .put('/api/admin/payments/email')
        .send({ required: true })
        .expect(200)
    ).body.emailRequired,
  ).toBe(true);
  const sans = { method: 'wave', phone: '0700000000' };
  const refus = await post(`/orders/${o.token}/pay`, sans).expect(400);
  expect(refus.body.message).toContain('e-mail');
  await post(`/orders/${o.token}/pay`, {
    ...sans,
    email: 'pas-une-adresse',
  }).expect(400);
  await sa
    .post(`/api/admin/events/${id}/email`)
    .send({ required: 'non' })
    .expect(400);
  await sa.post(`/api/admin/events/${id}/email`).send({}).expect(400);
  await sa
    .post(`/api/admin/events/${id}/email`)
    .send({ required: false })
    .expect(200);
  expect((await api().get(`/api/orders/${o.token}`)).body.emailRequired).toBe(
    false,
  );
  await post(`/orders/${o.token}/pay`, sans).expect(200);
  // Le réglage général facultatif n'enlève pas l'obligation d'un événement.
  await sa
    .post(`/api/admin/events/${id}/email`)
    .send({ required: true })
    .expect(200);
  await sa
    .put('/api/admin/payments/email')
    .send({ required: false })
    .expect(200);
  await post(`/orders/${o.token}/pay`, sans).expect(400);
  await sa
    .post(`/api/admin/events/${id}/email`)
    .send({ required: null })
    .expect(200);
  await post(`/orders/${o.token}/pay`, sans).expect(200);
});

test('billets envoyés une seule fois, une fois payés, et l’envoi raté est repris', async () => {
  const { slug } = await show();
  const o = await order(slug, ['A1-1', 'A1-2']);
  await post(`/orders/${o.token}/pay`, {
    method: 'wave',
    phone: '0700000000',
    email: ' Awa@Mail.test ',
  }).expect(200);
  await service.catchUp();
  await mails(TicketsMail, 'awa@mail.test', 0);
  transaction(links.at(-1)!.body);
  await service.catchUp();
  const [m] = await mails(TicketsMail, 'awa@mail.test');
  expect(m.html).toContain(`${ORIGIN}/commande/${o.token}`);
  expect(m.html).toContain('Bloc A, rang 1, siège 1');
  expect((await api().get(`/api/orders/${o.token}`)).body.sentTo).toBe(
    'a•••@mail.test',
  );
  await service.catchUp();
  await mails(TicketsMail, 'awa@mail.test');

  const envoi = boite.send.bind(boite);
  boite.send = () => Promise.reject(new Error('panne'));
  const token = await gratuit({ email: 'panne@mail.test' });
  const sent = async () =>
    (await db.select().from(orders).where(eq(orders.token, token)))[0].mailedAt;
  await expect.poll(sent, { timeout: 15_000 }).toBeNull();
  await new Promise((r) => setTimeout(r, 200));
  boite.send = envoi;
  await expect
    .poll(
      async () => {
        await service.catchUp();
        return boite.mails.filter((x) => x.to[0].address === 'panne@mail.test')
          .length;
      },
      { timeout: 15_000, interval: 300 },
    )
    .toBe(1);
}, 40_000);

test('billets retrouvés : le code part à l’adresse de l’achat, jamais à l’écran', async () => {
  const phone = '0505050505';
  const a = await gratuit({ phone, email: 'koffi@mail.test' });
  const b = await gratuit({ phone, email: 'autre@mail.test' });
  await gratuit({ phone: '0101010101' });

  const inconnu = await post('/retrievals', {
    contact: 'personne@mail.test',
  }).expect(200);
  const connu = await post('/retrievals', {
    contact: 'KOFFI@mail.test',
  }).expect(200);
  // Rien ne distingue une adresse connue d'une adresse inconnue.
  expect(Object.keys(inconnu.body)).toEqual(Object.keys(connu.body));
  expect(inconnu.body.sure).toBe(connu.body.sure);
  const [m] = await mails(FindMail, 'koffi@mail.test');
  await mails(FindMail, 'personne@mail.test', 0);
  expect(m.html).toContain(a);
  expect(m.html).not.toContain(b);
  const ouvre = (id: string, code: string) =>
    post(`/retrievals/${id}`, { code });
  await ouvre(inconnu.body.id, codeOf(m)).expect(400);
  const { body } = await ouvre(connu.body.id, codeOf(m)).expect(200);
  expect(body.orders.map((x: any) => x.token)).toEqual([a]);
  await ouvre(connu.body.id, codeOf(m)).expect(400); // déjà servi

  // Par numéro : chaque adresse reçoit seulement ses billets.
  const parNumero = await post('/retrievals', {
    contact: '+225 05 05 05 05 05',
  }).expect(200);
  expect([...parNumero.body.sentTo].sort()).toEqual([
    'a•••@mail.test',
    'k•••@mail.test',
  ]);
  expect(JSON.stringify(parNumero.body)).not.toContain(a);
  const deux = await mails(FindMail, 'autre@mail.test');
  const autre = await ouvre(parNumero.body.id, codeOf(deux[0])).expect(200);
  expect(autre.body.orders.map((x: any) => x.token)).toEqual([b]);

  await post('/retrievals', { contact: '0707070799' }).expect(404);
  const muet = await post('/retrievals', { contact: '0101010101' }).expect(404);
  expect(muet.body.message).toContain('sans adresse e-mail');
  await post('/retrievals', { contact: 'abc' }).expect(400);
});

test('billets retrouvés : essais et envois limités, événement passé écarté', async () => {
  const { slug, id } = await show([0]);
  await gratuit({ email: 'limite@mail.test' }, slug);
  const { body } = await post('/retrievals', {
    contact: 'limite@mail.test',
  }).expect(200);
  const [m] = await mails(FindMail, 'limite@mail.test');
  const faux = codeOf(m) === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++)
    await post(`/retrievals/${body.id}`, { code: faux }).expect(400);
  await post(`/retrievals/${body.id}`, { code: codeOf(m) }).expect(400);
  await Promise.all(
    [...Array(8)].map(() =>
      post('/retrievals', { contact: 'limite@mail.test' }).expect(200),
    ),
  );
  await mails(FindMail, 'limite@mail.test', 5);
  await new Promise((r) => setTimeout(r, 300));
  await mails(FindMail, 'limite@mail.test', 5);

  await gratuit({ phone: '0709090909', email: 'hier@mail.test' }, slug);
  await db
    .update(events)
    .set({
      startsAt: new Date(Date.now() - 72 * 3600_000),
      doorsAt: new Date(Date.now() - 73 * 3600_000),
    })
    .where(eq(events.id, id));
  await post('/retrievals', { contact: '0709090909' }).expect(404);
});

test('commissions : taux par défaut, exception par événement, figé sur chaque commande', async () => {
  const passwordHash = await argon2.hash('mot-de-passe-test');
  const [house] = await db
    .insert(organizations)
    .values({ name: 'Maison commissions' })
    .returning();
  const e = await show([30000, 10000]);
  await db.insert(users).values([
    {
      email: 'sa-commission@x.test',
      name: 'SA',
      role: 'super_admin',
      passwordHash,
      organizationId: house.id,
    },
    {
      email: 'orga-commission@x.test',
      name: 'Orga',
      role: 'organizer',
      passwordHash,
      organizationId: e.orgId,
    },
    {
      email: 'admin-commission@x.test',
      name: 'Admin',
      role: 'admin',
      passwordHash,
    },
  ]);
  const login = async (email: string) => {
    const res = await post('/auth/login', {
      email,
      password: 'mot-de-passe-test',
    }).expect(200);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    const call = (method: 'get' | 'put') => (path: string, body?: object) =>
      request(app.getHttpServer())
        [method](`/api${path}`)
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .send(body);
    return { get: call('get'), put: call('put') };
  };
  const [sa, orga, admin] = [
    await login('sa-commission@x.test'),
    await login('orga-commission@x.test'),
    await login('admin-commission@x.test'),
  ];
  const buy = async (seat: string) => {
    const o = await order(e.slug, [seat]);
    const [row] = await db
      .select()
      .from(orders)
      .where(eq(orders.token, o.token));
    return row;
  };
  const pays = async (id: string) => {
    await db
      .update(orders)
      .set({ status: 'paid', paidAt: new Date() })
      .where(eq(orders.id, id));
  };

  // Rien de choisi : 0 %.
  expect((await sa.get('/admin/commission').expect(200)).body).toEqual({
    percent: 0,
  });
  const first = await buy('A1-1');
  expect([first.commissionBp, first.commissionXof]).toEqual([0, 0]);

  // Droits : ni l'organisateur ni un admin simple ne règlent les taux.
  for (const who of [orga, admin]) {
    await who.put('/admin/commission', { percent: 3 }).expect(403);
    await who
      .put(`/admin/events/${e.id}/commission`, { percent: 3 })
      .expect(403);
    await who.get('/admin/commission').expect(403);
  }
  // Bornes et décimales.
  for (const percent of [-1, 100.5, 2.555, 'dix', null])
    await sa.put('/admin/commission', { percent }).expect(400);
  await sa.put('/admin/commission', {}).expect(400);
  await sa
    .put(`/admin/events/${e.id}/commission`, { percent: 101 })
    .expect(400);

  // Taux par défaut avec décimale : 2,5 % de 30 000 = 750.
  expect(
    (await sa.put('/admin/commission', { percent: 2.5 }).expect(200)).body,
  ).toEqual({ percent: 2.5 });
  const second = await buy('A1-2');
  expect([second.commissionBp, second.commissionXof]).toEqual([250, 750]);
  // Les commandes déjà passées ne bougent pas.
  await sa.put('/admin/commission', { percent: 5 }).expect(200);
  const [old] = await db.select().from(orders).where(eq(orders.id, second.id));
  expect([old.commissionBp, old.commissionXof]).toEqual([250, 750]);

  // Exception pour l'événement, puis retour au taux par défaut.
  expect(
    (
      await sa
        .put(`/admin/events/${e.id}/commission`, { percent: 10 })
        .expect(200)
    ).body,
  ).toEqual({ percent: 10 });
  const third = await buy('A1-3');
  expect([third.commissionBp, third.commissionXof]).toEqual([1000, 3000]);
  await sa.put(`/admin/events/${e.id}/commission`, { percent: 0 }).expect(200);
  const free = await buy('A1-4');
  expect([free.commissionBp, free.commissionXof]).toEqual([0, 0]);
  await sa
    .put(`/admin/events/${e.id}/commission`, { percent: null })
    .expect(200);
  const fourth = await buy('A1-5');
  expect([fourth.commissionBp, fourth.commissionXof]).toEqual([500, 1500]);
  // Arrondi au franc : 0,33 % de 30 000 = 99.
  await sa.put('/admin/commission', { percent: 0.33 }).expect(200);
  expect((await buy('C1-1')).commissionXof).toBe(99);
  await sa.put('/admin/commission', { percent: 5 }).expect(200);

  // Taux de l'organisateur : entre l'événement et le taux par défaut.
  const forOrg = `/admin/organizers/${e.orgId}/commission`;
  for (const who of [orga, admin])
    await who.put(forOrg, { percent: 1 }).expect(403);
  for (const percent of [-1, 101, 2.555])
    await sa.put(forOrg, { percent }).expect(400);
  await sa
    .put('/admin/organizers/00000000-0000-4000-8000-000000000000/commission', {
      percent: 1,
    })
    .expect(404);
  expect((await sa.put(forOrg, { percent: 8 }).expect(200)).body).toEqual({
    percent: 8,
  });
  const byOrg = await buy('A2-1');
  expect([byOrg.commissionBp, byOrg.commissionXof]).toEqual([800, 2400]);
  // Les autres organisateurs restent au taux par défaut.
  const other = await show([30000, 10000]);
  const elsewhere = await order(other.slug, ['A1-1']);
  const [apart] = await db
    .select()
    .from(orders)
    .where(eq(orders.token, elsewhere.token));
  expect(apart.commissionBp).toBe(500);
  // Le taux de l'événement passe avant, même à 0 %.
  await sa.put(`/admin/events/${e.id}/commission`, { percent: 0 }).expect(200);
  expect((await buy('A2-2')).commissionBp).toBe(0);
  const sheet = (
    await sa.get(`/admin/reports/organizers/${e.orgId}`).expect(200)
  ).body;
  expect(sheet).toMatchObject({
    ownBp: 800,
    commissionBp: 800,
    exceptions: [{ id: e.id, commissionBp: 0 }],
  });
  await sa
    .put(`/admin/events/${e.id}/commission`, { percent: null })
    .expect(200);
  expect(
    (await sa.get(`/admin/events/${e.id}/summary`).expect(200)).body.event,
  ).toMatchObject({ commissionBp: null, defaultBp: 800, rateBp: 800 });
  expect(
    (await orga.get(`/organizer/events/${e.id}`).expect(200)).body,
  ).toMatchObject({
    commissionRate: 8,
    commissionFollowed: 8,
    commissionByOrganizer: true,
  });
  expect(
    (await sa.get('/admin/audit?topic=commission').expect(200)).body.list,
  ).toContainEqual(
    expect.objectContaining({
      orgId: e.orgId,
      changes: [
        {
          what: 'Commission de l’organisateur',
          before: 'Taux par défaut',
          after: '8 %',
        },
      ],
    }),
  );
  // Sans taux d'organisateur, retour au taux par défaut.
  await sa.put(forOrg, { percent: null }).expect(200);
  expect((await buy('A2-3')).commissionBp).toBe(500);

  // Commission et net : seulement sur les commandes payées.
  for (const o of [second, third, fourth]) await pays(o.id);
  const mine = (await orga.get(`/organizer/events/${e.id}`).expect(200)).body;
  expect(mine).toMatchObject({
    revenueXof: 90000,
    commissionXof: 750 + 3000 + 1500,
    netXof: 90000 - 5250,
    commissionRate: 5,
    commissionPercent: null,
  });
  await orga
    .put(`/organizer/events/${e.id}/commission`, { percent: 0 })
    .expect(404);
  // Rien sur le site public.
  const pub = await api().get(`/api/events/${e.slug}`).expect(200);
  expect(JSON.stringify(pub.body)).not.toMatch(/commission|netXof/i);
  const list = await api().get('/api/events').expect(200);
  expect(JSON.stringify(list.body)).not.toMatch(/commission|netXof/i);
  await sa.put('/admin/commission', { percent: 0 }).expect(200);
});

test('historique, statistiques, acheteurs et fichiers : chacun chez soi', async () => {
  const passwordHash = await argon2.hash('mot-de-passe-test');
  const [house] = await db
    .insert(organizations)
    .values({ name: 'Maison historique' })
    .returning();
  const e = await show([20000, 5000]);
  const autre = await show();
  await db.insert(users).values([
    {
      email: 'sa-histo@x.test',
      name: 'SA',
      role: 'super_admin',
      passwordHash,
      organizationId: house.id,
    },
    {
      email: 'orga-histo@x.test',
      name: 'Orga',
      role: 'organizer',
      passwordHash,
      organizationId: e.orgId,
    },
  ]);
  const login = async (email: string) => {
    const res = await post('/auth/login', {
      email,
      password: 'mot-de-passe-test',
    }).expect(200);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    return (path: string) =>
      request(app.getHttpServer())
        .get(`/api${path}`)
        .set('Origin', ORIGIN)
        .set('Cookie', cookie);
  };
  const [sa, orga] = [
    await login('sa-histo@x.test'),
    await login('orga-histo@x.test'),
  ];
  await db
    .insert(schema.settings)
    .values({ key: 'commission_bp', enabled: true, value: 1000 })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: { value: 1000 },
    });
  const sell = async (
    slug: string,
    seats: string[],
    how: { method: string; provider: string; reference: string } | null,
    phone: string,
  ) => {
    const o = await order(slug, seats);
    const [row] = await db
      .update(orders)
      .set({
        status: 'paid',
        paidAt: new Date(),
        phone,
        email: `${phone}@x.test`,
      })
      .where(eq(orders.token, o.token))
      .returning();
    if (how)
      await db.insert(payments).values({
        orderId: row.id,
        provider: how.provider,
        method: how.method,
        ref: `8T${how.reference}`,
        providerReference: how.reference,
        amountXof: row.totalXof,
        status: 'succeeded',
        confirmedAt: new Date(),
      });
    return row;
  };
  const a = await sell(
    e.slug,
    ['A1-1', 'A1-2'],
    { method: 'wave', provider: 'fineopay', reference: 'REF-HISTO-A' },
    '0701010101',
  );
  await sell(
    e.slug,
    ['A1-3'],
    { method: 'orange', provider: 'fineopay', reference: 'REF-HISTO-B' },
    '0502020202',
  );
  await sell(autre.slug, ['A1-1'], null, '0103030303');
  // Un billet entré, une commande abandonnée, un paiement à rembourser.
  const [seat] = await db
    .select()
    .from(orderSeats)
    .where(eq(orderSeats.orderId, a.id));
  const [gate] = await db
    .insert(gates)
    .values({ eventId: e.id, name: 'Porte', token: randomUUID() })
    .returning();
  await db.insert(checkins).values({
    id: randomUUID(),
    seatId: seat.id,
    gateId: gate.id,
    accepted: true,
    scannedAt: new Date(),
  });
  const gone = await order(e.slug, ['B1-1']);
  await db
    .update(orders)
    .set({ status: 'expired' })
    .where(eq(orders.token, gone.token));
  await db.insert(payments).values({
    orderId: a.id,
    provider: 'fineopay',
    method: 'wave',
    ref: '8TDOUBLE',
    providerReference: 'REF-HISTO-DOUBLE',
    amountXof: 4000,
    status: 'refund_due',
    confirmedAt: new Date(),
  });

  const { body: sum } = await sa(`/admin/events/${e.id}/summary`).expect(200);
  expect(sum).toMatchObject({
    orders: 2,
    seats: 3,
    grossXof: 60000,
    commissionXof: 6000, // 10 % du prix des billets, pas des frais
    netXof: 54000,
    feesXof: 1000,
    abandoned: 1,
    refundCount: 1,
    refundXof: 4000,
    entered: 1,
    event: { rateBp: 1000 },
  });
  const byMethod = Object.fromEntries(
    sum.methods.map((m: any) => [m.method, m.orders]),
  );
  expect(byMethod).toEqual({ wave: 1, orange: 1 });

  const { body: h } = await sa(`/admin/reports/sales?event=${e.id}`).expect(
    200,
  );
  expect(h.list).toHaveLength(2);
  expect(h).toMatchObject({ total: 2, pages: 1 });
  const row = h.list.find((r: any) => r.reference === 'REF-HISTO-A');
  expect(row).toMatchObject({
    phone: '0701010101',
    email: '0701010101@x.test',
    provider: 'fineopay',
    method: 'wave',
    count: 2,
    entered: 1,
    ticketsXof: 40000,
    feeXof: 500,
  });
  expect(row.categories).toEqual([{ name: 'Cat 0', count: 2 }]);
  const found = await sa(
    `/admin/reports/sales?event=${e.id}&q=REF-HISTO-B`,
  ).expect(200);
  expect(found.body.list).toHaveLength(1);
  const byPhone = await sa(
    `/admin/reports/sales?event=${e.id}&q=0103030303`,
  ).expect(200);
  expect(byPhone.body.list).toEqual([]); // cette vente est d'un autre événement
  for (const bad of ['page=0', 'event=x', 'from=2026-02-31', 'days=0'])
    await sa(`/admin/reports/sales?${bad}`).expect(400);
  await sa(`/admin/events/${randomUUID()}/summary`).expect(404);
  // Filtres : moyen de paiement, structure, période.
  const count = async (query: string) =>
    (await sa(`/admin/reports/sales?${query}`).expect(200)).body.total;
  expect(await count(`event=${e.id}&method=wave`)).toBe(1);
  expect(await count(`org=${autre.orgId}&method=free`)).toBe(1);
  expect(await count(`event=${e.id}&days=7`)).toBe(2);
  expect(await count(`event=${e.id}&to=2026-01-01`)).toBe(0);

  // Statistiques de l'événement.
  const { body: st } = await sa(
    `/admin/reports/stats?event=${e.id}&days=7`,
  ).expect(200);
  expect(st.totals).toMatchObject({
    orders: 2,
    seats: 3,
    buyers: 2,
    ticketsXof: 60000,
    commissionXof: 6000,
    netXof: 54000,
  });
  expect(st.series).toHaveLength(7);
  expect(st.series.at(-1)).toMatchObject({ orders: 2, ticketsXof: 60000 });
  expect(st.categories).toEqual([
    { name: 'Cat 0', seats: 3, ticketsXof: 60000 },
  ]);
  expect(st.orders).toEqual({ paid: 2, waiting: 0, abandoned: 1 });
  // Longue période : une colonne par mois.
  const { body: year } = await sa(
    `/admin/reports/stats?event=${e.id}&days=365`,
  ).expect(200);
  expect(year.step).toBe('month');
  expect(year.series.at(-1).orders).toBe(2);

  // Fiche de l'organisateur, sans mot de passe.
  const { body: org } = await sa(`/admin/reports/organizers/${e.orgId}`).expect(
    200,
  );
  expect(org).toMatchObject({
    events: 1,
    orders: 2,
    seats: 3,
    revenueXof: 60000,
    netXof: 54000,
    refundCount: 1,
    entered: 1,
    users: [{ name: 'Orga', email: 'orga-histo@x.test' }],
  });
  expect(JSON.stringify(org)).not.toMatch(/argon2|hash/i);
  await sa(`/admin/reports/organizers/${randomUUID()}`).expect(404);

  // Un même client qui revient, avec un numéro écrit autrement.
  await sell(e.slug, ['A1-4'], null, '+225 07 01 01 01 01');
  const { body: people } = await sa(
    `/admin/reports/buyers?event=${e.id}`,
  ).expect(200);
  expect(people.totals).toMatchObject({ buyers: 2, loyal: 1, orders: 3 });
  expect(people.list[0]).toMatchObject({ orders: 2, seats: 3 });

  // Droits : un organisateur ne sort jamais de sa structure, même en la demandant.
  for (const path of [
    'reports/sales',
    'reports/buyers',
    'reports/stats',
    'reports/export/ventes',
    `reports/organizers/${e.orgId}`,
    `events/${e.id}/summary`,
  ]) {
    await orga(`/admin/${path}`).expect(403);
    await api().get(`/api/admin/${path}`).expect(401);
  }
  await api().get('/api/organizer/reports/sales').expect(401);
  const mine = (path: string) => orga(`/organizer/reports/${path}`).expect(200);
  for (const query of ['', `?org=${autre.orgId}`]) {
    const { body } = await mine(`sales${query}`);
    expect(body.total).toBe(3);
    expect(body.list.every((s: any) => s.eventId === e.id)).toBe(true);
    expect((await mine(`stats${query}`)).body.totals.orders).toBe(3);
    expect((await mine(`buyers${query}`)).body.total).toBe(2);
    expect((await mine(`events${query}`)).body.list).toHaveLength(1);
    const file = (
      await mine(`export/ventes${query}${query ? '&' : '?'}format=csv`)
    ).text;
    expect(file).toContain('07 •• •• •• 01');
    expect(file).not.toContain('0701010101');
    expect(file).not.toContain('0103030303');
  }
  // Coordonnées des clients : jamais en entier, nulle part.
  const seen = [
    (await mine('sales')).text,
    (await mine('buyers')).text,
    (await mine('export/ventes?format=csv')).text,
    (await mine('export/acheteurs?format=csv')).text,
  ].join('\n');
  expect(seen).not.toMatch(/0701010101|07 01 01 01 01/);
  for (const o of await db
    .select()
    .from(orders)
    .where(eq(orders.eventId, e.id))) {
    if (o.email) expect(seen).not.toContain(o.email);
    if (o.phone) expect(seen).not.toContain(o.phone);
  }
  // On ne les devine pas morceau par morceau ; le numéro entier trouve.
  expect((await mine('sales?q=070101')).body.total).toBe(0);
  expect((await mine('sales?q=0701010101')).body.total).toBe(2);
  // Les achats d'un client, sans son numéro dans l'adresse.
  const [loyal] = (await mine('buyers')).body.list;
  expect(loyal).toMatchObject({ orders: 2, phone: '07 •• •• •• 01' });
  expect((await mine(`sales?buyer=${loyal.id}`)).body.total).toBe(2);
  // Le super admin, lui, voit tout.
  expect(
    (await sa(`/admin/reports/buyers?event=${e.id}`).expect(200)).text,
  ).toMatch(/0701010101|07 01 01 01 01/);
  expect((await mine(`sales?event=${autre.id}`)).body.list).toEqual([]);
  expect((await mine(`events/${e.id}`)).body.orders).toBe(3);
  await orga(`/organizer/reports/events/${autre.id}`).expect(404);
  await orga('/organizer/reports/export/organisateurs').expect(404);
  const choices = (await mine('options')).body;
  expect(choices.organizers).toEqual([]);
  expect(choices.events).toHaveLength(1);

  // Fichiers : les mêmes filtres que l'écran ; un vrai classeur Excel.
  const csv = (
    await sa(
      `/admin/reports/export/ventes?format=csv&event=${e.id}&method=wave`,
    ).expect(200)
  ).text;
  expect(csv.trim().split('\r\n')).toHaveLength(2);
  expect(csv).toContain('REF-HISTO-A');
  await db
    .update(events)
    .set({ title: '=1+1;"piège" & <b>' })
    .where(eq(events.id, e.id));
  const trap = (
    await sa(
      `/admin/reports/export/evenements?format=csv&org=${e.orgId}`,
    ).expect(200)
  ).text;
  expect(trap).toContain(`"'=1+1;""piège"" & <b>"`); // jamais une formule
  for (const kind of ['ventes', 'acheteurs', 'evenements', 'organisateurs']) {
    const res = await sa(`/admin/reports/export/${kind}?q=&org=${e.orgId}`)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="8tickets-[a-z]+-[\d-]+\.xlsx"$/,
    );
    const book = join(storage, `${kind}.xlsx`);
    await writeFile(book, res.body);
    expect(execFileSync('unzip', ['-t', book]).toString()).toContain(
      'No errors',
    );
  }
  await sa('/admin/reports/export/autre').expect(404);
  await db
    .delete(schema.settings)
    .where(eq(schema.settings.key, 'commission_bp'));
});

test('moyens de paiement par prestataire et libellé de l’opérateur', async () => {
  const passwordHash = await argon2.hash('mot-de-passe-test');
  const [house] = await db
    .insert(organizations)
    .values({ name: 'Maison moyens' })
    .returning();
  await db.insert(users).values([
    {
      email: 'sa-moyens@x.test',
      name: 'SA',
      role: 'super_admin',
      passwordHash,
      organizationId: house.id,
    },
    {
      email: 'admin-moyens@x.test',
      name: 'Admin',
      role: 'admin',
      passwordHash,
    },
  ]);
  const cookies: Record<string, string> = {};
  const login = async (email: string) => {
    const res = await post('/auth/login', {
      email,
      password: 'mot-de-passe-test',
    }).expect(200);
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    cookies[email] = cookie;
    return (method: 'get' | 'put' | 'delete', path: string, body?: object) =>
      request(app.getHttpServer())
        [method](`/api${path}`)
        .set('Origin', ORIGIN)
        .set('Cookie', cookie)
        .send(body);
  };
  const [sa, admin] = [
    await login('sa-moyens@x.test'),
    await login('admin-moyens@x.test'),
  ];
  // Les réglages de production : aucune ligne = tout est activé.
  await db.delete(schema.paymentMethods);
  await db.delete(schema.providerMethods);
  await db.delete(schema.paymentProviders);
  await sa('put', '/admin/payments/providers/fineopay', { enabled: true });
  const options = async () =>
    (await api().get('/api/payments/options').expect(200)).body;
  const start = await options();
  expect(start.methods.map((m: any) => m.code)).toEqual([
    'orange',
    'mtn',
    'moov',
    'wave',
    'card',
  ]);
  // Rien retiré des champs existants, `showLabel` en plus, affiché par défaut.
  expect(start.methods[0]).toEqual({
    code: 'orange',
    name: 'Orange Money',
    provider: 'FineoPay',
    test: true, // le faux FineoPay des tests est en mode test
    showLabel: true,
    logoFile: null,
  });
  expect(start.feeXof).toBe(500);

  // Droits.
  await admin('put', '/admin/payments/providers/fineopay/methods/wave', {
    enabled: false,
  }).expect(403);
  await admin('put', '/admin/payments/display', {
    showLabel: false,
  }).expect(403);

  // Coupé chez FineoPay seulement : le moyen disparaît, les autres restent.
  const { body: cut } = await sa(
    'put',
    '/admin/payments/providers/fineopay/methods/wave',
    { enabled: false },
  ).expect(200);
  const fineo = cut.providers.find((p: any) => p.code === 'fineopay');
  expect(fineo.offers.find((o: any) => o.code === 'wave')).toMatchObject({
    enabled: false,
    active: false,
  });
  expect(fineo.offers.find((o: any) => o.code === 'orange')).toMatchObject({
    enabled: true,
    active: true,
  });
  expect((await options()).methods.map((m: any) => m.code)).not.toContain(
    'wave',
  );
  await sa('put', '/admin/payments/providers/fineopay/methods/inconnu', {
    enabled: false,
  }).expect(404);
  await sa('put', '/admin/payments/providers/inconnu/methods/wave', {
    enabled: false,
  }).expect(404);
  await sa('put', '/admin/payments/providers/fineopay/methods/wave', {
    enabled: 'oui',
  }).expect(400);

  // Deux prestataires actifs proposent « wave » : un seul encaisse.
  await sa('put', '/admin/payments/providers/simulator', { enabled: true });
  const { body: two } = await sa('get', '/admin/payments').expect(200);
  const simulator = two.providers.find((p: any) => p.code === 'simulator');
  expect(simulator.offers.find((o: any) => o.code === 'wave').active).toBe(
    true,
  );
  expect(
    two.providers
      .flatMap((p: any) => p.offers)
      .filter((o: any) => o.code === 'orange' && o.active),
  ).toHaveLength(1); // orange : un seul prestataire l'encaisse
  // Le simulateur coupe aussi « card » : FineoPay garde la main.
  await sa('put', '/admin/payments/providers/simulator/methods/card', {
    enabled: false,
  }).expect(200);
  const { body: after } = await sa('get', '/admin/payments').expect(200);
  for (const code of ['orange', 'mtn', 'moov', 'wave', 'card']) {
    const holders = after.providers.filter((p: any) =>
      p.offers.some((o: any) => o.code === code && o.active),
    );
    expect(holders.length).toBeLessThanOrEqual(1);
  }
  expect(after.methods.find((m: any) => m.code === 'card').active).toBe(
    'fineopay',
  );

  // Avec les noms ou logos seuls : pour tous, sans toucher à la disponibilité.
  const { body: hidden } = await sa('put', '/admin/payments/display', {
    showLabel: false,
  }).expect(200);
  expect(hidden).toMatchObject({ showLabel: false });
  expect(hidden.methods.every((m: any) => m.enabled)).toBe(true);
  const shown = async () =>
    (await options()).methods.map((m: any) => m.showLabel);
  expect(new Set(await shown())).toEqual(new Set([false]));
  await sa('put', '/admin/payments/display', {}).expect(400);
  // Une exception de prestataire n'efface pas ce choix.
  await sa('put', '/admin/payments/methods/orange', {
    enabled: true,
    provider: null,
  }).expect(200);
  expect(new Set(await shown())).toEqual(new Set([false]));
  await sa('put', '/admin/payments/display', { showLabel: true }).expect(200);
  // Ancien réglage moyen par moyen : tant qu'un nom est montré, tous le sont.
  await db
    .update(schema.paymentMethods)
    .set({ showLabel: false })
    .where(eq(schema.paymentMethods.method, 'mtn'));
  expect(new Set(await shown())).toEqual(new Set([true]));

  // Nom : visible du client, et vide pour revenir à celui d'origine.
  const orange = async () =>
    (await options()).methods.find((m: any) => m.code === 'orange');
  await sa('put', '/admin/payments/methods/orange/name', {
    name: '  Orange CI ',
  }).expect(200);
  expect((await orange()).name).toBe('Orange CI');
  await sa('put', '/admin/payments/methods/orange/name', {
    name: 'x'.repeat(25),
  }).expect(400);
  await sa('put', '/admin/payments/methods/constructor/name', {
    name: 'x',
  }).expect(404);
  await sa('put', '/admin/payments/methods/orange/name', { name: '' }).expect(
    200,
  );
  expect((await orange()).name).toBe('Orange Money');

  // Ordre : la liste entière ou rien.
  const ordre = ['wave', 'orange', 'mtn', 'moov', 'card'];
  await sa('put', '/admin/payments/order', { codes: ordre }).expect(200);
  expect((await options()).methods.map((m: any) => m.code)).toEqual(ordre);
  for (const codes of [['wave'], ['wave', 'wave', 'mtn', 'moov', 'card']])
    await sa('put', '/admin/payments/order', { codes }).expect(400);

  // Logo : réencodé, servi à tous, remplacé, puis retiré.
  const carre = (w: number, h: number) =>
    sharp({
      create: { width: w, height: h, channels: 4, background: '#00000000' },
    })
      .composite([
        {
          input: {
            create: {
              width: Math.round(w / 2),
              height: Math.round(h / 2),
              channels: 4,
              background: '#ff7900',
            },
          },
        },
      ])
      .png()
      .toBuffer();
  const envoie = async (cookie: string, image: Buffer) =>
    request(app.getHttpServer())
      .post('/api/admin/payments/methods/orange/logo')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .attach('logo', image, 'logo.png');
  const [saCookie, adminCookie] = [
    cookies['sa-moyens@x.test'],
    cookies['admin-moyens@x.test'],
  ];
  expect((await envoie(adminCookie, await carre(400, 400))).status).toBe(403);
  expect((await envoie(saCookie, Buffer.from('<svg/>'))).status).toBe(400);
  expect((await envoie(saCookie, await carre(40, 40))).status).toBe(400);
  expect((await envoie(saCookie, await carre(400, 200))).status).toBe(200);
  const premier = (await orange()).logoFile;
  const { body: recu } = await api()
    .get(`/api/payments/logos/${premier}`)
    .buffer(true)
    .parse((res: any, fin: any) => {
      const morceaux: Buffer[] = [];
      res.on('data', (x: Buffer) => morceaux.push(x));
      res.on('end', () => fin(null, Buffer.concat(morceaux)));
    })
    .expect(200);
  // Le vide transparent autour a disparu.
  expect(await sharp(recu).metadata()).toMatchObject({
    format: 'webp',
    width: 200,
    height: 100,
  });
  expect((await envoie(saCookie, await carre(300, 200))).status).toBe(200);
  expect((await orange()).logoFile).not.toBe(premier);
  await api().get(`/api/payments/logos/${premier}`).expect(404);
  await sa('delete', '/admin/payments/methods/orange/logo').expect(200);
  expect((await orange()).logoFile).toBeNull();
  await api().get('/api/payments/logos/..%2Fx.webp').expect(404);

  // On remet l'état de départ : plus aucune ligne, tout activé.
  await sa('put', '/admin/payments/providers/simulator', { enabled: false });
  await db.delete(schema.paymentMethods);
  await db.delete(schema.providerMethods);
  expect((await options()).methods).toHaveLength(5);
});

test('billets renforcés : QR tournant, un seul téléphone, envoi, guichet et responsable', async () => {
  const e = await show();
  const soon = (h: number) => new Date(Date.now() + h * 3_600_000);
  const doorsAt = soon(9);
  await db
    .update(events)
    .set({ secured: true, revealHours: 3, doorsAt, startsAt: soon(10) })
    .where(eq(events.id, e.id));
  const phone = () => {
    const { publicKey, privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'P-256',
    });
    const { x, y } = publicKey.export({ format: 'jwk' });
    const key = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(x!, 'base64url'),
      Buffer.from(y!, 'base64url'),
    ]).toString('base64url');
    const seal = (text: string) =>
      sign('sha256', Buffer.from(text), {
        key: privateKey,
        dsaEncoding: 'ieee-p1363',
      });
    return {
      key,
      name: keyName(key),
      qr: (ref: string, at = new Date()) => {
        const step = Math.floor(at.getTime() / 15_000);
        const head = Buffer.alloc(12);
        head.write(ref, 'hex');
        head.writeUInt32BE(step, 8);
        return `8R${pack(Buffer.concat([head, seal(entryMessage(ref, step))]))}`;
      },
      ask: (kind: string, ref: string, extra?: string) => {
        const at = Math.floor(Date.now() / 1000);
        const path = [`8tickets/${kind}`, ref, extra, at].filter(Boolean);
        return {
          ref,
          at,
          signature: seal(path.join('/')).toString('base64url'),
        };
      },
    };
  };
  const lastCode = async (to: string) => {
    await vi.waitFor(() =>
      expect(
        boite.mails.some(
          (m: any) =>
            JSON.stringify(m).includes(to) && /^\d{6} /.test(m.subject),
        ),
      ).toBe(true),
    );
    const found = boite.mails.filter(
      (m: any) => JSON.stringify(m).includes(to) && /^\d{6} /.test(m.subject),
    );
    return (found.at(-1) as any).subject.slice(0, 6) as string;
  };

  // L'e-mail est exigé : sans lui, on ne pourrait pas changer de téléphone.
  const o = await order(e.slug, ['A1-1', 'A1-2']);
  expect(o).toMatchObject({ secured: true, emailRequired: true });
  await post(`/orders/${o.token}/pay`, { method: 'orange' }).expect(400);
  await db
    .update(orders)
    .set({
      status: 'paid',
      paidAt: new Date(),
      email: 'awa@x.test',
      phone: '0701020304',
    })
    .where(eq(orders.token, o.token));

  // Aucun QR code ni code ne sort du serveur.
  const { body: view } = await api().get(`/api/orders/${o.token}`).expect(200);
  expect(view).toMatchObject({
    device: null,
    revealAt: new Date(doorsAt.getTime() - 3 * 3_600_000).toISOString(),
  });
  expect(view.seats[0].ref).toMatch(/^[0-9a-f]{16}$/);
  const screen = async (token: string) =>
    (await api().get(`/api/orders/${token}/tickets/screen`).expect(200)).body;
  const codes = await db
    .select({ code: orderSeats.code })
    .from(orderSeats)
    .innerJoin(orders, eq(orders.id, orderSeats.orderId))
    .where(eq(orders.token, o.token));
  for (const text of [view, await screen(o.token)].map((x) =>
    JSON.stringify(x),
  )) {
    expect(text).not.toContain(codes[0].code);
    expect(text).not.toContain('h1v1h-1Z');
  }
  await api().get(`/api/orders/${o.token}/tickets/apple`).expect(409);
  const pdf = await api().get(`/api/orders/${o.token}/tickets/pdf`).expect(200);
  expect(pdf.headers['content-disposition']).toContain('recu-8tickets');

  // Un seul téléphone à la fois ; en changer demande le code reçu par e-mail.
  const [awa, voleur, ami] = [phone(), phone(), phone()];
  await post(`/orders/${o.token}/device`, { key: 'x' }).expect(400);
  await post(`/orders/${o.token}/device`, {
    key: Buffer.alloc(65, 4).toString('base64url'),
  }).expect(400);
  const { body: mine } = await post(`/orders/${o.token}/device`, {
    key: awa.key,
  }).expect(200);
  expect(mine.device).toBe(awa.name);
  await post(`/orders/${o.token}/device`, { key: awa.key }).expect(200);
  await post(`/orders/${o.token}/device`, { key: voleur.key }).expect(403);
  const { body: asked } = await post(`/orders/${o.token}/device/code`).expect(
    200,
  );
  expect(asked.sentTo).toBe('a•••@x.test');
  const code = await lastCode('awa@x.test');
  await post(`/orders/${o.token}/device`, {
    key: voleur.key,
    request: asked.id,
    code: code === '000000' ? '111111' : '000000',
  }).expect(400);
  const awa2 = phone();
  await post(`/orders/${o.token}/device`, {
    key: awa2.key,
    request: asked.id,
    code,
  }).expect(200);

  // Portes : un agent simple et une responsable.
  const [org] = await db
    .select({ org: events.organizationId })
    .from(events)
    .where(eq(events.id, e.id));
  await db.insert(users).values({
    email: 'renfort@x.test',
    name: 'R',
    organizationId: org.org,
    passwordHash: await argon2.hash('motdepasse-long'),
  });
  const res = await post('/auth/login', {
    email: 'renfort@x.test',
    password: 'motdepasse-long',
  }).expect(200);
  const cookie = res.headers['set-cookie'][0].split(';')[0];
  const bo = (path = '', body: object = {}) =>
    post(`/organizer/events/${e.id}/gates${path}`, body).set('Cookie', cookie);
  await bo('', { name: 'Porte A' }).expect(201);
  const { body: made } = await bo('', { name: 'Chef', lead: true }).expect(201);
  const open = async (g: any) => {
    const token = g.url.split('/').pop();
    const { body } = await post(`/gate/${token}/open`, { pin: g.pin }).expect(
      200,
    );
    return { token, device: body.device as string };
  };
  const porte = await open(made.gates[0]),
    chef = await open(made.gates[1]);
  const sync = async (g: typeof porte, scans: object[] = [], since?: string) =>
    (
      await post(`/gate/${g.token}`, {
        scans,
        since,
        device: g.device,
      }).expect(200)
    ).body;
  const read = async (g: typeof porte, qr: string, at = new Date()) =>
    (await sync(g, [{ id: randomUUID(), code: qr, at: at.toISOString() }]))
      .results[0];
  const [r1, r2] = view.seats.map((s: any) => s.ref);

  await db
    .update(events)
    .set({ startsAt: soon(2), doorsAt: soon(1) })
    .where(eq(events.id, e.id));
  const list = await sync(porte);
  expect(list).toMatchObject({ secured: true, lead: false, undone: [] });
  expect(list.tickets.find((t: any) => t[0] === r1)[3]).toBe(awa2.key);

  // L'ancien téléphone, une capture périmée, une signature d'un autre, l'ancien code fixe.
  expect(await read(porte, awa.qr(r1))).toMatchObject({ status: 'moved' });
  expect(await read(porte, awa2.qr(r1, soon(-0.03)))).toMatchObject({
    status: 'stale',
  });
  expect(await read(porte, voleur.qr(r1))).toMatchObject({ status: 'moved' });
  expect(await read(porte, codes[0].code)).toMatchObject({ status: 'copy' });
  expect(await read(porte, awa2.qr('00000000000000aa'))).toMatchObject({
    status: 'unknown',
  });

  // Envoi à un ami : signé par le téléphone porteur, reprenable tant qu'il n'est pas ouvert.
  const send = (p: typeof awa, email: string, ref = r2) =>
    post(`/orders/${o.token}/send`, { ...p.ask('envoi', ref, email), email });
  await send(voleur, 'ami@x.test').expect(403);
  await send(awa2, 'awa@x.test').expect(400);
  await post(`/orders/${o.token}/send`, {
    ...awa2.ask('envoi', r2, 'ami@x.test'),
    email: 'voleur@x.test',
  }).expect(403);
  const { body: sent } = await send(awa2, 'ami@x.test').expect(200);
  expect(sent.tickets[1].sent).toEqual({
    to: 'a•••@x.test',
    canTakeBack: true,
  });
  await send(awa2, 'autre@x.test').expect(409);
  expect(await read(porte, awa2.qr(r2))).toMatchObject({ status: 'moved' });
  await post(`/orders/${o.token}/take-back`, awa2.ask('reprise', r2)).expect(
    200,
  );
  await send(awa2, 'ami@x.test').expect(200);
  const passOf = async () =>
    (
      await db
        .select()
        .from(schema.passes)
        .where(isNull(schema.passes.cancelledAt))
    )[0].token;
  const pass = await passOf();
  const [dead] = await db
    .select()
    .from(schema.passes)
    .where(isNotNull(schema.passes.cancelledAt));
  await api().get(`/api/orders/${dead.token}/tickets/screen`).expect(404);
  // L'ami ne voit que son billet, et le reçoit aussi avec « J'ai déjà un billet ».
  const { body: his } = await api().get(`/api/orders/${pass}`).expect(200);
  expect(his).toMatchObject({
    status: 'paid',
    received: true,
    receivedFrom: 'a•••@x.test',
    device: null,
  });
  expect((await screen(pass)).receivedFrom).toBe('a•••@x.test');
  expect((await screen(o.token)).receivedFrom).toBeNull();
  expect(his.seats.map((s: any) => s.ref)).toEqual([r2]);
  await vi.waitFor(() =>
    expect(JSON.stringify(boite.mails)).toContain(`/billet/${pass}`),
  );
  const { body: lost } = await post('/retrievals', {
    contact: 'ami@x.test',
  }).expect(200);
  const { body: back } = await post(`/retrievals/${lost.id}`, {
    code: await lastCode('ami@x.test'),
    key: ami.key,
  }).expect(200);
  expect(back.orders).toEqual([
    { token: pass, event: e.slug, receivedFrom: 'a•••@x.test' },
  ]);
  expect((await screen(pass)).device).toBe(ami.name);
  const { body: late } = await post(
    `/orders/${o.token}/take-back`,
    awa2.ask('reprise', r2),
  ).expect(409);
  expect(late.message).toMatch(/Trop tard/);

  // La porte apprend le changement et ne laisse entrer que le bon téléphone.
  const news = await sync(porte, [], new Date().toISOString());
  expect(news.tickets.find((t: any) => t[0] === r2)[3]).toBe(ami.key);
  expect(await read(porte, ami.qr(r2))).toMatchObject({ status: 'ok' });
  await post(`/orders/${pass}/send`, {
    ...ami.ask('envoi', r2, 'encore@x.test'),
    email: 'encore@x.test',
  }).expect(409);

  // Annuler une entrée : la responsable seulement.
  const plain = await read(porte, ami.qr(r2));
  expect(plain.status).toBe('used');
  expect(plain.entry).toBeUndefined();
  const { entry } = await read(chef, ami.qr(r2));
  await post(`/gate/${porte.token}/undo`, {
    entry,
    device: porte.device,
  }).expect(403);
  const undo = () =>
    post(`/gate/${chef.token}/undo`, { entry, device: chef.device });
  await undo().expect(200);
  await undo().expect(409);
  expect((await sync(porte, [], new Date().toISOString())).undone).toEqual([
    r2,
  ]);
  expect(await read(porte, ami.qr(r2))).toMatchObject({ status: 'ok' });
  expect((await sync(porte, [], new Date().toISOString())).undone).toEqual([]);

  // Guichet, sans smartphone : numéro de l'achat, puis code reçu par e-mail.
  const desk = (g: typeof porte, path: string, body: object) =>
    post(`/gate/${g.token}/desk${path}`, { ...body, device: g.device });
  await desk(porte, '', { contact: '0701020304' }).expect(403);
  await desk(chef, '', { contact: '0500000000' }).expect(404);
  const { body: help } = await desk(chef, '', {
    contact: '+225 07 01 02 03 04',
  }).expect(200);
  expect(help.tickets.map((t: any) => t.ref)).toEqual([r1]);
  expect(JSON.stringify(help)).not.toContain('awa@');
  await vi.waitFor(() =>
    expect(JSON.stringify(boite.mails)).toContain('guichet de'),
  );
  const enter = (refs: string[], c: string) =>
    desk(chef, `/${help.request}`, { refs, code: c });
  const deskCode = await lastCode('awa@x.test');
  const { body: inside } = await enter([r1], deskCode).expect(200);
  expect(inside).toMatchObject({ entered: [{ ref: r1 }], refused: [] });
  await enter([r1], deskCode).expect(400);
  expect(await read(porte, awa2.qr(r1))).toMatchObject({ status: 'used' });

  // Beaucoup de refus d'un coup : la porte est signalée à l'organisateur.
  const calm = await api()
    .get(`/api/organizer/events/${e.id}/gates`)
    .set('Cookie', cookie)
    .expect(200);
  expect(calm.body.gates[0].alert).toBe(0);
  for (let i = 0; i < 10; i++) await read(porte, 'faux');
  const { body: loud } = await bo(`/${made.gates[0].id}/release`).expect(200);
  expect(loud.gates[0].alert).toBeGreaterThanOrEqual(10);
  expect(loud.gates[0]).toMatchObject({ taken: false });
  // Libéré : l'ancien téléphone est dehors, le nouveau code ouvre.
  await post(`/gate/${porte.token}`, {
    scans: [],
    device: porte.device,
  }).expect(403);
  await open(loud.gates[0]);

  // Le super admin règle le délai et le mode ; personne d'autre.
  await db.insert(users).values({
    email: 'patronne@x.test',
    name: 'SA',
    role: 'super_admin',
    organizationId: org.org,
    passwordHash: await argon2.hash('mot-de-passe-test'),
  });
  const sa = (
    await post('/auth/login', {
      email: 'patronne@x.test',
      password: 'mot-de-passe-test',
    }).expect(200)
  ).headers['set-cookie'][0].split(';')[0];
  const rule = { secured: null, revealHours: 12 };
  await post(`/admin/events/${e.id}/protection`, rule)
    .set('Cookie', cookie)
    .expect(403);
  await post(`/admin/events/${e.id}/protection`, { ...rule, revealHours: 900 })
    .set('Cookie', sa)
    .expect(400);
  await post(`/admin/events/${e.id}/protection`, rule)
    .set('Cookie', sa)
    .expect(200);
  // Réglage général : standard dans ces tests.
  expect(await screen(o.token)).toMatchObject({ secured: false });
  await api()
    .put('/api/admin/protection')
    .set('Origin', ORIGIN)
    .set('Cookie', sa)
    .send({ secured: true, revealHours: 6 })
    .expect(200);
  const now = await screen(o.token);
  const [row] = await db.select().from(events).where(eq(events.id, e.id));
  expect(now).toMatchObject({
    secured: true,
    revealAt: new Date(row.doorsAt.getTime() - 12 * 3_600_000).toISOString(),
  });
  await db
    .update(schema.settings)
    .set({ enabled: false })
    .where(eq(schema.settings.key, 'ticket_security'));
});

test('les notifications : billets prêts, changement de date, QR code arrivé', async () => {
  const { PushService } = await import('../src/push/push.service.js');
  const push = app.get(PushService);
  const soon = (h: number) => new Date(Date.now() + h * 3_600_000);
  const e = await show([0]);
  await db
    .update(events)
    .set({ startsAt: soon(72), doorsAt: soon(71) })
    .where(eq(events.id, e.id));
  const token = await gratuit({ phone: '0700000009' }, e.slug);
  const link = `/orders/${token}/push`;
  await post(link, { token: 'x', platform: 'ios' }).expect(400);
  await post('/orders/inconnu/push', {
    token: 'telephone-un-0123456789',
    platform: 'ios',
  }).expect(404);
  for (const t of ['telephone-un-0123456789', 'parti-0123456789-0123'])
    await post(link, { token: t, platform: 'ios' }).expect(200);
  const mine = () =>
    firebase.sent.filter((m) => m.token === 'telephone-un-0123456789');

  // Rien de neuf : personne n'est dérangé.
  await push.run();
  expect(mine()).toHaveLength(0);

  // Nouvelle date : un seul message, et le téléphone sans l'app est oublié.
  firebase.fails = true;
  await db
    .update(events)
    .set({ startsAt: soon(96) })
    .where(eq(events.id, e.id));
  await push.run();
  expect(mine()).toHaveLength(0);
  firebase.fails = false;
  await push.run();
  await push.run();
  expect(mine()).toHaveLength(1);
  expect(mine()[0]).toMatchObject({
    auth: 'Bearer passe',
    url: '/v1/projects/projet-test/messages:send',
    notification: { title: `Changement : ${e.slug}` },
  });
  expect(mine()[0].data.billet).toBe(
    createHash('sha256').update(token).digest('hex').slice(0, 16),
  );
  const left = await db.select().from(schema.pushDevices);
  expect(left.map((d) => d.token)).not.toContain('parti-0123456789-0123');

  // Payé pendant que l'app était fermée.
  await db.update(schema.pushDevices).set({ readyAt: null });
  await push.run();
  expect(mine().at(-1).notification.title).toBe('Vos billets sont prêts');

  // Le QR code apparaît : renforcé seulement, et une seule fois.
  await db
    .update(events)
    .set({ secured: true, revealHours: 400 })
    .where(eq(events.id, e.id));
  await push.run();
  await push.run();
  expect(mine()).toHaveLength(3);
  expect(mine()[2].notification.title).toBe('Votre QR code est arrivé');
});

test('reporter ou changer de lieu : billets gardés, acheteurs prévenus', async () => {
  const { PushService } = await import('../src/push/push.service.js');
  const push = app.get(PushService);
  const soon = (h: number) => new Date(Date.now() + h * 3_600_000);
  const e = await show([0]);
  await db
    .update(events)
    .set({
      startsAt: soon(5),
      doorsAt: soon(4),
    })
    .where(eq(events.id, e.id));
  const token = await gratuit({ phone: '0700000010' }, e.slug);
  // Renforcé après l'achat, sinon l'e-mail serait exigé.
  await db
    .update(events)
    .set({ secured: true, revealHours: 6 })
    .where(eq(events.id, e.id));
  const phone = 'telephone-report-0123456789';
  await post(`/orders/${token}/push`, { token: phone, platform: 'ios' }).expect(
    200,
  );
  const mine = () => firebase.sent.filter((m) => m.token === phone);
  const url = `/admin/events/${e.id}/move`;
  const dates = { startsAt: soon(100), doorsAt: soon(99) };
  const passwordHash = await argon2.hash('mot-de-passe-test');
  await db.insert(users).values(
    (['super_admin', 'admin'] as const).map((role) => ({
      email: `${role}@report.test`,
      name: role,
      role,
      organizationId: e.orgId,
      passwordHash,
    })),
  );
  const cookie = async (role: string) =>
    (
      await post('/auth/login', {
        email: `${role}@report.test`,
        password: 'mot-de-passe-test',
      }).expect(200)
    ).headers['set-cookie'][0].split(';')[0];
  const sa = await cookie('super_admin');
  await post(url, dates)
    .set('Cookie', await cookie('admin'))
    .expect(403);
  await post(url, { ...dates, startsAt: soon(-1) })
    .set('Cookie', sa)
    .expect(400);
  await post(url, { startsAt: soon(99), doorsAt: soon(100) })
    .set('Cookie', sa)
    .expect(400);
  // Sièges numérotés : la salle ne change pas.
  const place = { name: 'Stade du Port', commune: 'Treichville' };
  await post(url, { ...dates, place })
    .set('Cookie', sa)
    .expect(400);
  await post(url, { ...dates, place: { name: e.slug, commune: 'Cocody' } })
    .set('Cookie', sa)
    .expect(200);
  await push.run();
  expect(mine().map((m) => m.notification.title)).toEqual([
    `Changement : ${e.slug}`,
  ]);
  // Le billet est toujours là, et son QR code sera de nouveau annoncé.
  const { body } = await api().get(`/api/orders/${token}`).expect(200);
  expect(body.status).toBe('paid');
  const [device] = await db
    .select()
    .from(schema.pushDevices)
    .where(eq(schema.pushDevices.token, phone));
  expect(device.revealedAt).toBeNull();

  // Places non numérotées : le lieu peut changer.
  await db
    .update(events)
    .set({ plan: { ...STANDARD_PLAN, placement: 'libre' } as Plan })
    .where(eq(events.id, e.id));
  await post(url, { ...dates, place })
    .set('Cookie', sa)
    .expect(200);
  await push.run();
  expect(mine()).toHaveLength(2);
  expect(mine()[1].notification.body).toContain('Stade du Port, Treichville');
  await db.update(events).set({ status: 'draft' }).where(eq(events.id, e.id));
  await post(url, dates).set('Cookie', sa).expect(404);
});

test('messages du super admin : programmés, envoyés une seule fois, à qui il faut', async () => {
  const { MessagesService } =
    await import('../src/messages/messages.service.js');
  const run = () => app.get(MessagesService).run();
  const { messages, messageTargets, newsDevices, pushDevices } = schema;
  await db.delete(pushDevices);
  const soon = (h: number) => new Date(Date.now() + h * 3_600_000);
  const [e, autre] = [await show([0]), await show([0])];
  await db
    .update(events)
    .set({ startsAt: soon(400), doorsAt: soon(399) })
    .where(eq(events.id, e.id));
  const passwordHash = await argon2.hash('mot-de-passe-test');
  await db.insert(users).values(
    (
      [
        ['super_admin', 'Chef'],
        ['admin', 'Adjoint'],
        ['organizer', 'Awa'],
        ['organizer', 'Koffi'],
      ] as const
    ).map(([role, name]) => ({
      email: `${name.toLowerCase()}@messages.test`,
      name,
      role,
      organizationId: e.orgId,
      passwordHash,
    })),
  );
  const login = async (name: string) =>
    (
      await post('/auth/login', {
        email: `${name}@messages.test`,
        password: 'mot-de-passe-test',
      }).expect(200)
    ).headers['set-cookie'][0].split(';')[0] as string;
  const sa = await login('chef');
  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path = '',
    body?: object,
    cookie = sa,
  ) =>
    request(app.getHttpServer())
      [method](`/api/admin/messages${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  for (const name of ['adjoint', 'awa']) {
    const c = await login(name);
    await call('get', '?channel=push', undefined, c).expect(403);
    await call('post', '', { messages: [] }, c).expect(403);
  }
  await api().get('/api/admin/messages?channel=push').expect(401);

  // Trois téléphones : A et B ont des billets, C n'a rien acheté. B et C veulent les nouveautés.
  const tel = (x: string) => `telephone-${x}-0123456789`;
  const [a, b] = [
    await gratuit({ phone: '0700000101', email: 'a@acheteur.test' }, e.slug),
    await gratuit({ phone: '0700000102' }, autre.slug),
  ];
  await post(`/orders/${a}/push`, { token: tel('A'), platform: 'ios' }).expect(
    200,
  );
  await post(`/orders/${b}/push`, { token: tel('B'), platform: 'ios' }).expect(
    200,
  );
  await post('/news', { token: 'court', platform: 'ios' }).expect(400);
  for (const x of ['B', 'C', 'C'])
    await post('/news', { token: tel(x), platform: 'android' }).expect(200);
  await post('/news', {
    token: 'parti-nouveautes-0123456789',
    platform: 'ios',
  }).expect(200);

  const base = { channel: 'push', kind: 'info', title: 'Info', body: 'Texte' };
  const count = async (m: object) =>
    (
      await call('post', '/preview', {
        messages: [{ ...base, ...m }],
      }).expect(200)
    ).body.counts[0];
  expect(await count({ to: 'all' })).toBe(2);
  expect(await count({ to: 'all', kind: 'news' })).toBe(3);
  expect(await count({ to: 'event', event: e.id })).toBe(1);
  // Sans accord pour les nouveautés, A n'en reçoit pas.
  expect(await count({ to: 'event', event: e.id, kind: 'news' })).toBe(0);
  expect(await count({ to: 'some', people: ['0700000101'] })).toBe(1);
  expect(
    await count({ to: 'some', people: ['a@acheteur.test', '0700000102'] }),
  ).toBe(2);
  expect(
    (await call('get', '/people?channel=push&q=07%2000%2000%2001%2001')).body,
  ).toMatchObject([{ key: '0700000101', note: e.slug }]);
  const awa = (await call('get', '/people?channel=mail&q=awa')).body[0];
  expect(awa.label).toBe('Awa');

  // Refus : textes trop longs, date passée, personne à joindre.
  const refuse = (m: object) =>
    call('post', '', { messages: [{ ...base, to: 'all', ...m }] }).expect(400);
  await refuse({ title: 'x'.repeat(66) });
  await refuse({ body: 'x'.repeat(241) });
  await refuse({ body: '  ' });
  await refuse({ sendAt: soon(-1) });
  await refuse({ sendAt: soon(24 * 400) });
  await refuse({ to: 'some', people: [] });
  await refuse({ to: 'some', people: ['0799999999'] });
  await refuse({ channel: 'mail', to: 'event', event: e.id });
  expect(await db.$count(messages)).toBe(0);

  // Plusieurs d'un coup : l'un part tout de suite, les autres attendent leur heure.
  const mine = (title: string) =>
    firebase.sent.filter((m) => m.notification.title === title);
  const { body: made } = await call('post', '', {
    messages: [
      {
        ...base,
        title: 'Nouvelle sortie',
        kind: 'news',
        to: 'all',
        open: e.id,
      },
      { ...base, title: 'Pour plus tard', to: 'all', sendAt: soon(2) },
      { ...base, title: 'À annuler', to: 'all', sendAt: soon(3) },
    ],
  }).expect(201);
  await Promise.all([run(), run()]);
  await run();
  expect(
    mine('Nouvelle sortie')
      .map((m) => m.token)
      .sort(),
  ).toEqual([tel('B'), tel('C')]);
  expect(mine('Nouvelle sortie')[0]).toMatchObject({
    data: { sortie: e.slug, canal: 'nouveautes' },
    android: { notification: { channel_id: 'nouveautes', tag: made.ids[0] } },
    apns: { headers: { 'apns-collapse-id': made.ids[0] } },
  });
  // Le téléphone sans l'app est compté en échec, puis oublié.
  expect(
    (await db.select().from(newsDevices)).map((d) => d.token).sort(),
  ).toEqual([tel('B'), tel('C')]);
  let { body: l } = await call('get', '?channel=push').expect(200);
  expect(l).toMatchObject({ total: 3, waiting: 2, reach: [2, 2] });
  expect(l.list.map((m: any) => [m.title, m.status])).toEqual([
    ['Pour plus tard', 'scheduled'],
    ['À annuler', 'scheduled'],
    ['Nouvelle sortie', 'sent'],
  ]);
  expect(l.list[2]).toMatchObject({ sent: 2, failed: 1 });
  // Rien ne reste des destinataires.
  expect(await db.$count(messageTargets)).toBe(0);

  // Modifier, annuler ; ensuite c'est trop tard.
  const [, plus, annule] = made.ids;
  await call('delete', `/${annule}`).expect(200);
  await call('delete', `/${annule}`).expect(409);
  await call('put', `/${plus}`, {
    ...base,
    title: 'Corrigé',
    to: 'event',
    event: e.id,
    sendAt: soon(1),
  }).expect(200);
  await run();
  expect(mine('Corrigé')).toHaveLength(0);

  // L'heure arrive ; Firebase tombe, puis revient : une seule notification au final.
  const due = () =>
    db
      .update(messages)
      .set({ sendAt: soon(-0.01) })
      .where(eq(messages.id, plus));
  const retry = () => db.update(messageTargets).set({ at: soon(-1) });
  firebase.fails = true;
  await due();
  await run();
  l = (await call('get', '?channel=push&view=sending')).body;
  expect(l.list[0]).toMatchObject({ title: 'Corrigé', left: 1 });
  await call('put', `/${plus}`, { ...base, to: 'all', sendAt: soon(1) }).expect(
    409,
  );
  firebase.fails = false;
  await run();
  expect(mine('Corrigé')).toHaveLength(0); // pas avant une minute
  await retry();
  await Promise.all([run(), run(), run()]);
  await run();
  expect(mine('Corrigé').map((m) => m.token)).toEqual([tel('A')]);
  await call('delete', `/${plus}`).expect(409);

  // Trois échecs : le message est en échec, sans insister.
  const status = async (id: string) =>
    (await db.select().from(messages).where(eq(messages.id, id)))[0];
  const create = async (m: object) =>
    (
      await call('post', '', {
        messages: [{ ...base, to: 'all', ...m }],
      }).expect(201)
    ).body.ids[0] as string;
  firebase.fails = true;
  const rate = await create({ title: 'Raté' });
  for (let i = 0; i < 4; i++) {
    await run();
    await retry();
  }
  firebase.fails = false;
  await run();
  expect(await status(rate)).toMatchObject({ status: 'failed', failed: 2 });
  expect(mine('Raté')).toHaveLength(0);

  // L'API s'est arrêtée en plein envoi : celui qui a peut-être reçu n'est pas relancé, l'autre oui.
  const coupe = await create({ title: 'Coupé', sendAt: soon(1) });
  await db
    .update(messages)
    .set({ status: 'sending' })
    .where(eq(messages.id, coupe));
  await db.insert(messageTargets).values([
    { messageId: coupe, target: tel('A'), status: 'sending', at: soon(-1) },
    { messageId: coupe, target: tel('B'), at: soon(-1) },
  ]);
  await run();
  expect(mine('Coupé').map((m) => m.token)).toEqual([tel('B')]);
  expect(await status(coupe)).toMatchObject({ sent: 1, failed: 1 });

  // Serveur éteint trop longtemps : un message de la veille ne part pas.
  const vieux = await create({ title: 'Périmé', sendAt: soon(1) });
  await db
    .update(messages)
    .set({ sendAt: soon(-20) })
    .where(eq(messages.id, vieux));
  await run();
  expect(await status(vieux)).toMatchObject({ status: 'failed', sent: 0 });
  expect(mine('Périmé')).toHaveLength(0);

  // Nouveautés coupées dans l'app.
  await post('/news/off', { token: tel('C') }).expect(200);
  expect(await count({ to: 'all', kind: 'news' })).toBe(1);

  // Organisateurs : un e-mail chacun, sans l'adresse des autres, et le texte est neutralisé.
  const mail = {
    channel: 'mail',
    kind: 'info',
    title: 'Vos versements',
    body: 'Bonsoir <b>tous</b>\n\nÀ lundi.',
  };
  const avant = boite.mails.length;
  await create({ ...mail, to: 'some', people: [awa.key] });
  await run();
  expect(boite.mails.length).toBe(avant + 1);
  const recu = boite.mails.at(-1)!;
  expect(JSON.stringify(recu.to)).toContain('awa@messages.test');
  expect(recu.subject).toBe('Vos versements');
  expect(recu.html).toContain('Bonsoir &lt;b&gt;tous&lt;/b&gt;');
  await create({ ...mail, to: 'all' });
  await run();
  const lot = boite.mails
    .slice(avant + 1)
    .map((m) => [...m.to, ...m.cc, ...m.bcc].map((x) => x.address));
  expect(lot).toHaveLength(await count({ ...mail, to: 'all' }));
  for (const to of lot) expect(to).toHaveLength(1);
  // Ni le super admin, ni l'adjoint.
  expect(lot.join()).not.toMatch(/chef@|adjoint@/);
});

test('nouvel événement validé : une annonce à qui l’a voulu, groupée, jamais deux fois', async () => {
  const { MessagesService } =
    await import('../src/messages/messages.service.js');
  const { nextAt, DEFAULT_ANNOUNCE } =
    await import('../src/messages/announce.rules.js');
  const { messages, newsDevices, pushDevices } = schema;
  await db.delete(pushDevices);
  await db.delete(newsDevices);
  await db.delete(messages);
  await db.update(events).set({ announceAt: null });

  // L'heure : quinze minutes d'attente, jamais la nuit, une annonce par jour.
  const d = (s: string) => new Date(`2027-01-${s}:00Z`);
  const quand = (since: string, sent: number, now: string) =>
    nextAt(DEFAULT_ANNOUNCE, d(since), sent, d(now)).toISOString().slice(8, 16);
  expect(quand('10T14:00', 0, '10T14:01')).toBe('10T14:15');
  expect(quand('10T14:00', 0, '10T14:30')).toBe('10T14:30');
  expect(quand('10T19:50', 0, '10T19:51')).toBe('11T09:00');
  expect(quand('10T03:00', 0, '10T03:01')).toBe('10T09:00');
  expect(quand('10T14:00', 1, '10T14:30')).toBe('11T09:00');
  expect(quand('09T14:00', 0, '10T09:00')).toBe('10T09:00');

  const [a, b, c, seul] = [
    await show([0]),
    await show([0]),
    await show([0]),
    await show([0]),
  ];
  const cookie = await cookieDe(a.orgId, 'annonces@x.test');
  await db
    .update(users)
    .set({ role: 'super_admin' })
    .where(eq(users.email, 'annonces@x.test'));
  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/admin${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  const valider = async (id: string, body?: object) => {
    await db
      .update(events)
      .set({ status: 'submitted' })
      .where(eq(events.id, id));
    await call('post', `/events/${id}/publish`, body).expect(200);
  };
  const rules = {
    enabled: true,
    fromHour: 0,
    toHour: 24,
    waitMinutes: 60,
    perDay: 2,
  };
  await call('put', '/announcements/rules', { ...rules, toHour: 0 }).expect(
    400,
  );
  await call('put', '/announcements/rules', {
    ...rules,
    fromHour: 20,
    toHour: 9,
  }).expect(400);
  await call('put', '/announcements/rules', rules).expect(200);
  const tel = 'telephone-annonce-0123456789';
  await post('/news', { token: tel, platform: 'android' }).expect(200);

  // Trois validés : l'un sans prévenir, l'autre retiré de la liste.
  await valider(a.id);
  await valider(b.id);
  await valider(c.id, { notify: false });
  const run = () => app.get(MessagesService).run();
  await run();
  expect(await db.$count(messages)).toBe(0);
  let vue = (await call('get', '/announcements').expect(200)).body;
  expect(vue.waiting.map((e: any) => e.id)).toEqual([a.id, b.id]);
  expect(vue.next).toBeTruthy();

  const recus = () => firebase.sent.filter((m) => m.token === tel);
  await call('put', '/announcements/rules', {
    ...rules,
    waitMinutes: 0,
  }).expect(200);
  await Promise.all([run(), run()]);
  await run();
  expect(recus().map((m) => m.notification)).toEqual([
    { title: '2 nouveaux événements', body: `${a.slug} · ${b.slug}` },
  ]);
  // Remis en ligne : déjà annoncé, plus rien ne part.
  await valider(a.id);
  await run();
  expect(recus()).toHaveLength(1);

  // Un seul : il s'ouvre au toucher, avec son affiche sur Android.
  await valider(seul.id);
  await run();
  expect(recus()[1]).toMatchObject({
    notification: { title: `Nouveau : ${seul.slug}` },
    data: { sortie: seul.slug, canal: 'nouveautes' },
    android: { notification: { image: `${ORIGIN}/api/covers/x.webp` } },
  });
  // Deux par jour, pas plus ; un retrait vide la file, et couper aussi.
  await valider(c.id);
  await run();
  expect(recus()).toHaveLength(2);
  await call('delete', `/announcements/${c.id}`).expect(200);
  await call('delete', `/announcements/${c.id}`).expect(409);
  await valider(c.id);
  await call('put', '/announcements/rules', {
    ...rules,
    enabled: false,
  }).expect(200);
  vue = (await call('put', '/announcements/rules', rules).expect(200)).body;
  expect(vue.waiting).toEqual([]);
  // Le client et l'organisateur n'ont rien à savoir de cette file.
  const pub = (await api().get(`/api/events/${c.slug}`).expect(200)).body;
  expect(JSON.stringify(pub)).not.toContain('announce');
  await db.delete(newsDevices);
});

test('versions de l’app : le niveau le plus fort des versions manquées l’emporte', async () => {
  const e = await show([0]);
  const awa = await cookieDe(e.orgId, 'versions@x.test');
  const go = (
    method: 'get' | 'post' | 'put',
    path: string,
    body?: object,
    cookie = awa,
  ) =>
    request(app.getHttpServer())
      [method](`/api/admin/app${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .send(body);
  await go('get', '/releases').expect(403);
  await db
    .update(users)
    .set({ role: 'super_admin' })
    .where(eq(users.email, 'versions@x.test'));
  const voir = async (version: string, platform = 'ios') =>
    (
      await api()
        .get(`/api/app/update?platform=${platform}&version=${version}`)
        .expect(200)
    ).body.update;
  await api().get('/api/app/update?platform=ios&version=abc').expect(400);
  expect(await voir('1.0.0')).toBeNull();

  const v = {
    platform: 'ios',
    version: '1.0.9',
    level: 'major',
    notes: 'Paiement corrigé.',
    inStore: true,
  };
  await go('post', '/releases', { ...v, version: '1.0' }).expect(400);
  await go('post', '/releases', { ...v, inStore: false }).expect(400);
  const { id } = (await go('post', '/releases', v).expect(201)).body;
  await go('post', '/releases', v).expect(409);
  await go('post', '/releases', {
    ...v,
    version: '1.0.10',
    level: 'minor',
    notes: 'Petites corrections.',
    notesEn: 'Small fixes.',
  }).expect(201);
  expect(await voir('1.0.8')).toMatchObject({
    version: '1.0.10',
    level: 'major',
    everyHours: 0,
    notes: 'Petites corrections.',
    notesEn: 'Small fixes.',
  });
  expect(await voir('1.0.9')).toMatchObject({ level: 'minor', everyHours: 48 });
  expect(await voir('1.0.10')).toBeNull();
  expect(await voir('1.0.8', 'android')).toBeNull();

  // Rétrogradée, puis arrêtée.
  const edit = { level: 'medium', notes: 'Paiement corrigé.', active: true };
  await go('put', `/releases/${id}`, edit).expect(200);
  expect(await voir('1.0.8')).toMatchObject({
    level: 'medium',
    everyHours: 24,
  });
  await go('put', '/rules', { minorHours: 72, mediumHours: 12 }).expect(200);
  expect((await voir('1.0.8')).everyHours).toBe(12);
  await go('put', `/releases/${id}`, { ...edit, active: false }).expect(200);
  expect(await voir('1.0.8')).toMatchObject({ level: 'minor', everyHours: 72 });
  await go('put', '/rules', { minorHours: 0, mediumHours: 12 }).expect(400);
});

/** Un compte pour la structure de l'événement, et ses requêtes. */
async function compte(orgId: string, email: string) {
  const cookie = await cookieDe(orgId, email);
  return (path: string, body: object = {}) =>
    post(path, body).set('Cookie', cookie);
}
async function cookieDe(orgId: string, email: string): Promise<string> {
  await db.insert(users).values({
    email,
    name: 'O',
    organizationId: orgId,
    passwordHash: await argon2.hash('mot-de-passe-test'),
  });
  const res = await post('/auth/login', {
    email,
    password: 'mot-de-passe-test',
  }).expect(200);
  return res.headers['set-cookie'][0].split(';')[0];
}

test('un bloc, plusieurs catégories : chaque rang a son prix', async () => {
  // Bloc A : rang 1 VIP, rang 2 premium, le reste grand public.
  const plan: Plan = { rings: [{ blocks: [{ id: 'A', rows: [4, 4, 4, 4] }] }] };
  const e = await show([9000, 5000, 2000], { A: [0, 1, 2, 2] }, plan);
  const o = await order(e.slug, ['A1-1', 'A2-1', 'A4-4']);
  const { body } = await api().get(`/api/orders/${o.token}`).expect(200);
  expect(body.seats.map((s: any) => [s.category, s.priceXof])).toEqual([
    ['Cat 0', 9000],
    ['Cat 1', 5000],
    ['Cat 2', 2000],
  ]);
  expect(capacities(plan, { A: [0, 1, 2, 2] }, 3)).toEqual([4, 4, 8]);
});

test('places gardées pour des billets papier : jamais vendues en ligne', async () => {
  const plan: Plan = {
    rings: [
      {
        blocks: [
          { id: 'A', rows: [5, 5], sans: ['1-2'] },
          { id: 'B Business', rows: [3, 4], suite: true },
        ],
      },
    ],
  };
  const e = await show([0, 3000], { A: [0, 0], 'B Business': [1, 1] }, plan);
  const mine = await compte(e.orgId, 'papier@x.test');
  const url = `/organizer/events/${e.id}/paper`;
  await post(url, { paper: {} }).expect(401);
  const [autre] = await db
    .insert(organizations)
    .values({ name: 'Autre papier' })
    .returning();
  await (
    await compte(autre.id, 'papier2@x.test')
  )(url, { paper: {} }).expect(404);
  for (const bad of [
    { A: [[0, 2]] },
    { A: [[3, 2]] },
    { A: [[1, 11]] },
    { A: [1, 2] },
    { A: 'tout' },
  ])
    await mine(url, { paper: bad }).expect(400);
  // Il faut laisser au moins une place en ligne par catégorie.
  expect(
    (await mine(url, { paper: { A: [[1, 10]] } }).expect(400)).body.message,
  ).toContain('Cat 0');

  // Rang 1 entier et la première place du rang 2 ; numéros 3 à 5 du Business.
  const { body } = await mine(url, {
    paper: {
      A: [
        [6, 6],
        [1, 5],
      ],
      'B Business': [[3, 5]],
    },
  }).expect(200);
  expect(body.paper).toEqual({ A: [[1, 6]], 'B Business': [[3, 5]] });
  expect(body.ticketTypes.map((t: any) => t.capacity)).toEqual([4, 4]);
  const gardees = [
    'A1-1',
    'A1-3',
    'A1-4',
    'A1-5',
    'A2-1',
    'B Business1-3',
    'B Business2-4',
    'B Business2-5',
  ];
  expect((await taken(e.slug)).sort()).toEqual(gardees);
  for (const seat of ['A2-1', 'B Business2-5'])
    await post('/orders', { event: e.slug, seats: [seat] }).expect(409);
  await order(e.slug, ['A2-2']);

  // Une place retenue en ligne ne peut plus passer au papier.
  expect(
    (await mine(url, { paper: { A: [[7, 7]] } }).expect(409)).body.message,
  ).toContain('Bloc A, rang 2, siège 2');
  await mine(url, { paper: {} }).expect(200);
  expect(await taken(e.slug)).toEqual(['A2-2']);
  await order(e.slug, ['A2-1']);
});

test('l’entrée à prendre est écrite sur le billet', async () => {
  const { plan } = JSON.parse(
    readFileSync('seed/palais-des-congres.json', 'utf8'),
  ) as { plan: Plan };
  const eco = 'Entrée Eco et Premium',
    chic = 'Entrée Business et First';
  const porte = (nom: string, over = {}) => ({
    type: 'entree' as const,
    nom,
    x: 0,
    z: 0,
    ...over,
  });
  /** `salle` : portes du plan ; `ici` : portes réglées pour l'événement. */
  const pour = (seat: string, category: string, salle: Plan, ici?: any[]) =>
    entranceOf(
      {
        plan: salle,
        zones: { A: [0, 1, 2], B: [0, 1, 2] },
        portes: ici ?? null,
      },
      seat,
      category,
    );
  const salle = (...noms: string[]): Plan => ({
    ...STANDARD_PLAN,
    portes: noms.map((nom) => porte(nom)),
  });
  expect(pour('A Business1-1', 'x', plan)).toBe(chic);
  expect(pour('H Eco1-1', 'x', plan)).toBe(eco);
  const blocs = salle('Blocs A et B', 'VIP');
  expect(pour('B1-1', 'VIP', blocs)).toBe('Entrée Blocs A et B');
  expect(pour('C1-1', 'VIP', salle('Nord', 'Vip'))).toBe('Entrée Vip');
  expect(pour('B1-1', 'VIP', salle('Nord'))).toBeNull();
  expect(pour('B1-1', 'VIP', STANDARD_PLAN)).toBeNull();
  // Réglé par l'organisateur : dans le même bloc, chaque catégorie a sa porte.
  const ici = [
    porte('Nord', { pour: [0] }),
    porte('Porte 3', { pour: [1] }),
    porte('Sud', { pour: [1] }),
    porte('Parking', { type: 'sortie', pour: [0] }),
    porte('Est'),
  ];
  expect(pour('A1-1', 'x', blocs, ici)).toBe('Entrée Nord, sortie Parking');
  expect(pour('A2-1', 'x', blocs, ici)).toBe('Porte 3 ou Sud');
  expect(pour('A3-1', 'x', blocs, ici)).toBe('Entrée Est');
  expect(pour('A3-1', 'x', blocs, [])).toBeNull();

  const zones = Object.fromEntries(
    plan.rings.flatMap((r) =>
      r.blocks.map((b) => [b.id, b.rows!.map(() => 0)]),
    ),
  );
  const e = await show([0], zones, plan);
  const { token } = await order(e.slug, ['A Business1-1', 'H Eco1-1']);
  await post(`/orders/${token}/pay`, {
    method: 'wave',
    phone: '0700000000',
  }).expect(200);
  const { body } = await api().get(`/api/orders/${token}`).expect(200);
  expect(body.seats.map((s: any) => s.entrance)).toEqual([chic, eco]);
  const { body: screen } = await api()
    .get(`/api/orders/${token}/tickets/screen`)
    .expect(200);
  expect(screen.tickets.map((t: any) => t.entrance)).toEqual([chic, eco]);
  await api().get(`/api/orders/${token}/tickets/pdf`).expect(200);

  // L'organisateur change les portes après coup : les billets suivent.
  const mine = await compte(e.orgId, 'portes@x.test');
  const url = `/organizer/events/${e.id}/portes`;
  await post(url, { portes: [] }).expect(401);
  for (const bad of [
    'x',
    [{ ...porte('A'), pour: [1] }],
    [{ ...porte('A'), pour: 'tous' }],
    [porte('')],
    [{ type: 'entree', nom: 'Sans place' }],
    Array(21).fill(porte('A')),
  ])
    await mine(url, { portes: bad }).expect(400);
  const { body: regle } = await mine(url, {
    portes: [porte('Lagune', { pour: [0], x: 5 })],
  }).expect(200);
  // Une porte pour toutes les catégories est une porte pour tout le monde.
  expect(regle.portes).toEqual([porte('Lagune', { x: 5 })]);
  const shown = async () =>
    (await api().get(`/api/events/${e.slug}`).expect(200)).body.plan.portes;
  expect(await shown()).toEqual([porte('Lagune', { x: 5 })]);
  const { body: apres } = await api().get(`/api/orders/${token}`).expect(200);
  expect(apres.seats[0].entrance).toBe('Entrée Lagune');
  await mine(url, { portes: null }).expect(200);
  expect(await shown()).toEqual(plan.portes);
});

test('type de billets changé : les clients sont prévenus une seule fois', async () => {
  const { TicketMailService } =
    await import('../src/orders/ticket-mail.service.js');
  const courrier = app.get(TicketMailService);
  const e = await show([0]);
  const token = await gratuit({ email: 'change@mail.test' }, e.slug);
  await gratuit({ phone: '0102030405' }, e.slug); // sans e-mail : personne à prévenir
  await mails(TicketsMail, 'change@mail.test');
  await courrier.settled();
  await db.insert(users).values({
    email: 'chef-securite@x.test',
    name: 'SA',
    role: 'super_admin',
    organizationId: e.orgId,
    passwordHash: await argon2.hash('mot-de-passe-test'),
  });
  const cookie = (
    await post('/auth/login', {
      email: 'chef-securite@x.test',
      password: 'mot-de-passe-test',
    }).expect(200)
  ).headers['set-cookie'][0].split(';')[0];
  const regle = (secured: boolean | null) =>
    post(`/admin/events/${e.id}/protection`, { secured, revealHours: 3 })
      .set('Cookie', cookie)
      .expect(200);

  await courrier.tellSecurity(0);
  await regle(true);
  await courrier.tellSecurity(); // trop tôt : le réglage peut encore changer
  await mails(SecurityMail, 'change@mail.test', 0);
  await courrier.tellSecurity(-1000);
  await courrier.tellSecurity(-1000);
  const [m] = await mails(SecurityMail, 'change@mail.test');
  expect(m.html).toContain('ne permettent plus d’entrer');
  expect(m.html).toContain(`${ORIGIN}/billet/${token}`);

  // Essayé puis remis comme avant : pas d'e-mail.
  await regle(false);
  await regle(true);
  await courrier.tellSecurity(-1000);
  await mails(SecurityMail, 'change@mail.test');
  await regle(false);
  await courrier.tellSecurity(-1000);
  expect((await mails(SecurityMail, 'change@mail.test', 2))[1].html).toContain(
    'QR code fixe',
  );
});
