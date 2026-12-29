import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  InMemoryMailTransport,
  MailSmtpError,
  MailTransport,
} from '@nestjs/mail';
import * as argon2 from 'argon2';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import request from 'supertest';
import { CodeMail, WelcomeMail } from '../src/mail/mails.js';
import { users, venues } from '../src/db/schema.js';
import { COLORS, STANDARD_PLAN, standardZones } from '../src/halls/plan.js';

process.loadEnvFile('.env');
const url = process.env.TEST_DATABASE_URL!;
const ORIGIN = 'https://site.test';
const boite = new InMemoryMailTransport();
let app: NestExpressApplication;
let pool: pg.Pool;
let storage: string;
let venueId: string;

beforeAll(async () => {
  // La base de test est recréée à chaque fois ; jamais celle de développement.
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error('Base de test attendue.');
  const main = new URL(url);
  main.pathname = '/postgres';
  const root = new pg.Client({ connectionString: main.toString() });
  await root.connect();
  await root.query(`drop database if exists "${name}" with (force)`);
  await root.query(`create database "${name}"`);
  await root.end();
  pool = new pg.Pool({ connectionString: url });
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: './drizzle' });
  await db.insert(users).values({
    email: 'admin@x.test',
    name: 'Admin',
    role: 'admin',
    passwordHash: await argon2.hash('admin-de-test'),
  });
  const [hall] = await db
    .insert(venues)
    .values({
      name: 'Grande Salle',
      commune: 'Treichville',
      plan: STANDARD_PLAN,
      confirmed: true,
    })
    .returning();
  venueId = hall.id;
  storage = await mkdtemp(join(tmpdir(), '8tickets-'));
  Object.assign(process.env, {
    DATABASE_URL: url,
    STORAGE_DIR: storage,
    WEB_ORIGIN: ORIGIN,
  });
  const { AppModule } = await import('../src/app.module.js');
  const { setup } = await import('../src/setup.js');
  const mod = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(MailTransport)
    .useValue(boite)
    .compile();
  app = mod.createNestApplication<NestExpressApplication>();
  setup(app);
  await app.init();
}, 30_000);

afterAll(async () => {
  await app?.close();
  await pool?.end();
  if (storage) await rm(storage, { recursive: true });
});

/** Le cookie est « Secure » : le client de test, en http, doit le renvoyer à la main. */
const keep = (a: ReturnType<typeof agent>, res: request.Response) =>
  a.set('Cookie', res.headers['set-cookie'][0].split(';')[0]);
const agent = () => request.agent(app.getHttpServer()).set('Origin', ORIGIN);
async function organizer(name: string) {
  const a = agent();
  const { id } = await signup(a, name);
  const res = await a
    .post('/api/auth/verify')
    .send({ id, code: lastCode(name) })
    .expect(201);
  return keep(a, res);
}
const signup = async (a: ReturnType<typeof agent>, name: string) =>
  (
    await a
      .post('/api/auth/register')
      .send({
        email: `${name}@x.test`,
        password: 'mot-de-passe-test',
        name,
        organization: `${name} Prod`,
      })
      .expect(201)
  ).body as { id: string };
const lastCode = (name: string) =>
  boite.mails
    .filter((m) => m.mail === CodeMail && m.to[0].address === `${name}@x.test`)
    .at(-1)!
    .subject.slice(0, 6);
async function admin() {
  const a = agent();
  const res = await a
    .post('/api/auth/login')
    .send({ email: 'Admin@x.test', password: 'admin-de-test' })
    .expect(200);
  return keep(a, res);
}
const event = (over = {}) => ({
  title: 'Fête de la Lagune',
  category: 'Concert',
  description: 'Une grande soirée au bord de l’eau.',
  venueId,
  zones: standardZones(2),
  startsAt: '2099-05-01T20:00:00Z',
  doorsAt: '2099-05-01T18:30:00Z',
  ticketTypes: [
    { name: 'Carré or', priceXof: 30000, color: COLORS[0] },
    { name: 'Public', priceXof: 5000, color: COLORS[1] },
  ],
  ...over,
});
const photo = (w = 800, h = 1200) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#E31837' } })
    .withExif({ IFD0: { Copyright: 'SECRET-EXIF' } })
    .jpeg()
    .toBuffer();
const publicTitles = async () =>
  (await request(app.getHttpServer()).get('/api/events').expect(200)).body.map(
    (e: any) => e.title,
  );

test('un organisateur crée un événement, un administrateur le publie', async () => {
  const orga = await organizer('awa');
  const { body: e } = await orga
    .post('/api/organizer/events')
    .send(event())
    .expect(201);
  expect(e).toMatchObject({
    status: 'draft',
    slug: expect.stringMatching(/^fete-de-la-lagune-/),
  });

  await orga.post(`/api/organizer/events/${e.id}/submit`).expect(400); // pas d'affiche
  const cover = await orga
    .post(`/api/organizer/events/${e.id}/cover`)
    .attach('cover', await photo(), 'a.jpg')
    .expect(200);
  expect(cover.body).toMatchObject({ coverWidth: 800, coverHeight: 1200 });
  const img = await request(app.getHttpServer())
    .get(`/api/covers/${cover.body.coverFile}`)
    .expect(200)
    .expect('Content-Type', /webp/);
  expect(img.body.includes('SECRET-EXIF')).toBe(false);

  await orga.post(`/api/organizer/events/${e.id}/submit`).expect(200);
  await orga.put(`/api/organizer/events/${e.id}`).send(event()).expect(409);
  expect(await publicTitles()).not.toContain(e.title);
  await request(app.getHttpServer()).get(`/api/events/${e.slug}`).expect(404);

  const boss = await admin();
  await boss.post(`/api/admin/events/${e.id}/publish`).expect(200);
  await boss.post(`/api/admin/events/${e.id}/publish`).expect(409);
  expect(await publicTitles()).toContain(e.title);
  const { body: pub } = await request(app.getHttpServer())
    .get(`/api/events/${e.slug}`)
    .expect(200);
  expect(pub.ticketTypes).toEqual([
    { name: 'Carré or', priceXof: 30000, color: COLORS[0], instalments: false },
    { name: 'Public', priceXof: 5000, color: COLORS[1], instalments: false },
  ]);
  for (const k of ['id', 'organizationId', 'reviewedBy', 'rejectionReason'])
    expect(pub).not.toHaveProperty(k);

  await orga.post(`/api/organizer/events/${e.id}/withdraw`).expect(200);
  expect(await publicTitles()).not.toContain(e.title);
});

test('un refus explique pourquoi, puis l’événement peut être corrigé et renvoyé', async () => {
  const orga = await organizer('binta');
  const { body: e } = await orga
    .post('/api/organizer/events')
    .send(event())
    .expect(201);
  await orga
    .post(`/api/organizer/events/${e.id}/cover`)
    .attach('cover', await photo(), 'a.jpg')
    .expect(200);
  await orga.post(`/api/organizer/events/${e.id}/submit`).expect(200);
  const boss = await admin();
  await boss
    .post(`/api/admin/events/${e.id}/reject`)
    .send({ reason: '' })
    .expect(400);
  await boss
    .post(`/api/admin/events/${e.id}/reject`)
    .send({ reason: 'Affiche illisible.' })
    .expect(200);
  const { body: r } = await orga
    .get(`/api/organizer/events/${e.id}`)
    .expect(200);
  expect(r).toMatchObject({
    status: 'rejected',
    rejectionReason: 'Affiche illisible.',
  });
  await orga
    .put(`/api/organizer/events/${e.id}`)
    .send(event({ title: 'Nouveau nom' }))
    .expect(200);
  await orga.post(`/api/organizer/events/${e.id}/submit`).expect(200);
});

test('chaque organisateur ne voit et ne touche que ses événements', async () => {
  const [a, b] = [await organizer('chantal'), await organizer('didier')];
  const { body: e } = await a
    .post('/api/organizer/events')
    .send(event())
    .expect(201);
  expect((await b.get('/api/organizer/events').expect(200)).body).toEqual([]);
  await b.get(`/api/organizer/events/${e.id}`).expect(404);
  await b.put(`/api/organizer/events/${e.id}`).send(event()).expect(404);
  await b.post(`/api/organizer/events/${e.id}/submit`).expect(404);
  await b.post(`/api/organizer/events/${e.id}/withdraw`).expect(404);
  await b
    .post(`/api/organizer/events/${e.id}/cover`)
    .attach('cover', await photo(), 'a.jpg')
    .expect(404);
});

test('les espaces privés sont fermés, et la déconnexion est réelle', async () => {
  await agent().get('/api/organizer/events').expect(401);
  await agent().get('/api/admin/events').expect(401);
  const orga = await organizer('emma');
  await orga.get('/api/admin/events').expect(403);
  await (await admin()).get('/api/organizer/events').expect(403);
  const login = await agent()
    .post('/api/auth/login')
    .send({ email: 'emma@x.test', password: 'mot-de-passe-test' })
    .expect(200);
  const cookie = login.headers['set-cookie'][0];
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/Secure/);
  const token = cookie.split(';')[0];
  await agent().get('/api/auth/me').set('Cookie', token).expect(200);
  await agent().post('/api/auth/logout').set('Cookie', token).expect(200);
  await agent().get('/api/auth/me').set('Cookie', token).expect(401);
});

test('les requêtes venues d’un autre site et les mots de passe essayés en série sont refusés', async () => {
  const srv = app.getHttpServer();
  await request(srv).post('/api/auth/logout').expect(403);
  await request(srv)
    .post('/api/auth/logout')
    .set('Origin', 'https://pirate.test')
    .expect(403);
  const codes: number[] = [];
  for (let i = 0; i < 12; i++)
    codes.push(
      (
        await agent()
          .post('/api/auth/login')
          .send({ email: 'cible@x.test', password: 'x' })
      ).status,
    );
  expect(codes.slice(0, 10)).toEqual(Array(10).fill(401));
  expect(codes[11]).toBe(429);
});

test('les saisies et images incorrectes sont refusées', async () => {
  const orga = await organizer('fatou');
  const bad = [
    event({ ticketTypes: [] }),
    event({ ticketTypes: [{ name: 'A', priceXof: 10.5, color: COLORS[0] }] }),
    event({ ticketTypes: [{ name: 'A', priceXof: -1, color: COLORS[0] }] }),
    event({
      startsAt: '2001-01-01T20:00:00Z',
      doorsAt: '2001-01-01T19:00:00Z',
    }),
    event({ doorsAt: '2099-05-01T22:00:00Z' }),
    event({ title: '' }),
    event({ zones: {} }), // catégories sans places
    event({ zones: { ...standardZones(2), A: [0] } }), // autre plan
    event({ zones: { ...standardZones(2), A: [0, 0, 0, 0, 7] } }),
    event({ venueId: 'x' }),
    event({ venueId: '00000000-0000-4000-8000-000000000000' }),
    event({ ticketTypes: [{ name: 'A', priceXof: 1000, color: 'red' }] }),
  ];
  for (const b of bad)
    await orga.post('/api/organizer/events').send(b).expect(400);
  const { body: e } = await orga
    .post('/api/organizer/events')
    .send(event({ status: 'published' }))
    .expect(201);
  expect(e.status).toBe('draft');
  const url = `/api/organizer/events/${e.id}/cover`;
  await orga
    .post(url)
    .attach(
      'cover',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      'a.png',
    )
    .expect(400);
  await orga
    .post(url)
    .attach('cover', await photo(100, 100), 'a.jpg')
    .expect(400);
  await orga
    .post(url)
    .attach('cover', Buffer.alloc(11 * 1024 * 1024), 'a.jpg')
    .expect(413);
  await agent().get('/api/covers/..%2f..%2f.env').expect(404);
});

it('création par questions : chacun reprend ses propres réponses', async () => {
  const a = await organizer('edwige');
  const b = await organizer('felix');
  const lire = async (qui: typeof a) =>
    (await qui.get('/api/organizer/draft').expect(200)).body.answers;
  expect(await lire(a)).toBeNull();
  await a
    .put('/api/organizer/draft')
    .send({ answers: { category: 'Concert' } })
    .expect(200);
  await a
    .put('/api/organizer/draft')
    .send({ answers: { category: 'Concert', title: 'Essai', libre: null } })
    .expect(200);
  expect(await lire(a)).toEqual({
    category: 'Concert',
    title: 'Essai',
    libre: null,
  });
  expect(await lire(b)).toBeNull();
  await b.put('/api/organizer/draft').send({ answers: 'x' }).expect(400);
  await b
    .put('/api/organizer/draft')
    .send({ answers: { title: 'x'.repeat(7000) } })
    .expect(400);
  await request(app.getHttpServer()).get('/api/organizer/draft').expect(401);
  await a.delete('/api/organizer/draft').expect(200);
  expect(await lire(a)).toBeNull();
});

it('inscription : pas de compte sans le code reçu par e-mail', async () => {
  const a = agent();
  const first = await signup(a, 'code');
  const old = lastCode('code');
  const verify = (id: string, code: string) =>
    a.post('/api/auth/verify').send({ id, code });
  const login = (status: number) =>
    a
      .post('/api/auth/login')
      .send({ email: 'code@x.test', password: 'mot-de-passe-test' })
      .expect(status);
  await login(401);

  // Cinq essais au plus, puis même le bon code est refusé.
  const wrong = old === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await verify(first.id, wrong).expect(400);
  await verify(first.id, old).expect(400);

  // Un code ne vaut que pour l'inscription qui l'a demandé.
  const second = await signup(a, 'code');
  const code = lastCode('code');
  if (code !== old) await verify(second.id, old).expect(400);
  await verify(second.id, `${code.slice(0, 3)} ${code.slice(3)}`).expect(201);
  await login(200);
  await verify(second.id, code).expect(400);
  expect(
    boite.mails.filter(
      (m) => m.mail === WelcomeMail && m.to[0].address === 'code@x.test',
    ),
  ).toHaveLength(1);
  await a
    .post('/api/auth/register')
    .send({
      email: 'CODE@x.test',
      password: 'mot-de-passe-test',
      name: 'Autre',
      organization: 'Autre',
    })
    .expect(409);
});

it('inscription : code périmé, envois limités, panne d’e-mail', async () => {
  const a = agent();
  const late = await signup(a, 'tard');
  await pool.query('update signups set expires_at = now() where id = $1', [
    late.id,
  ]);
  await a
    .post('/api/auth/verify')
    .send({ id: late.id, code: lastCode('tard') })
    .expect(400);
  for (let i = 0; i < 4; i++) await signup(a, 'tard');
  const again = {
    email: 'tard@x.test',
    password: 'mot-de-passe-test',
    name: 'tard',
    organization: 'tard Prod',
  };
  await a.post('/api/auth/register').send(again).expect(429);

  boite.failNext(
    new MailSmtpError('RCPT TO', { code: 550, text: 'User unknown' }),
  );
  await a
    .post('/api/auth/register')
    .send({ ...again, email: 'panne@x.test' })
    .expect(422);
  const { rows } = await pool.query(
    "select 1 from signups where email = 'panne@x.test'",
  );
  expect(rows).toHaveLength(0);
});
