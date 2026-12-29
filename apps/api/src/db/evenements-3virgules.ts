// Événements d'essai de la structure « 3virgules », billets de 1 à 5 F. Relancé, il n'ajoute que ceux qui manquent.
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { capacities, COLORS, type Zones } from '../halls/plan.js';
import { demoZones, hallFile, NAMES, type Hall } from './demo.js';
import { events, organizations, ticketTypes, venues } from './schema.js';

const PRICES = [5, 3, 1];
const LIST = [
  {
    slug: '3virgules-live',
    title: '3virgules Live',
    category: 'Concert',
    starts: '2027-01-16T20:00Z',
    doors: '2027-01-16T18:30Z',
    hall: 'anoumabo' as Hall,
    cover: 'live.webp',
    size: [900, 1200],
    description:
      'Événement d’essai de la billetterie. Aucun concert n’aura lieu à cette date.',
  },
  {
    slug: '3virgules-comedy',
    title: '3virgules Comedy',
    category: 'Humour',
    starts: '2027-01-23T19:30Z',
    doors: '2027-01-23T18:30Z',
    hall: 'parc-expositions' as Hall,
    cover: 'comedy.webp',
    size: [1000, 1000],
    description:
      'Événement d’essai de la billetterie. Aucun spectacle n’aura lieu à cette date.',
  },
  {
    slug: '3virgules-gala',
    title: '3virgules Gala',
    category: 'Concert',
    starts: '2027-02-06T20:00Z',
    doors: '2027-02-06T18:30Z',
    hall: 'palais-des-congres' as Hall,
    cover: 'gala.webp',
    size: [900, 1200],
    // Les quatre secteurs du plan de la salle, de la scène vers le fond.
    sectors: ['First', 'Business', 'Premium', 'Eco'],
    prices: [5, 4, 3, 1],
    description:
      'Événement d’essai de la billetterie. Aucun gala n’aura lieu à cette date.',
  },
];

const { DATABASE_URL, STORAGE_DIR } = process.env;
if (!DATABASE_URL || !STORAGE_DIR)
  throw new Error('DATABASE_URL ou STORAGE_DIR manque dans apps/api/.env');
const pool = new pg.Pool({ connectionString: DATABASE_URL });
const db = drizzle(pool);

try {
  const found = await db
    .select()
    .from(organizations)
    .where(
      sql`lower(regexp_replace(${organizations.name}, '\\s', '', 'g')) in ('3virgules', '3virgule')`,
    );
  if (found.length !== 1) {
    const all = await db
      .select({ name: organizations.name })
      .from(organizations);
    throw new Error(
      `${found.length} structure « 3virgules » trouvée, il en faut une seule. Rien n'a été créé. Structures : ${all.map((o) => o.name).join(', ')}`,
    );
  }
  const covers = join(STORAGE_DIR, 'covers');
  await mkdir(covers, { recursive: true });

  await db.transaction(async (tx) => {
    for (const e of LIST) {
      const { name, commune } = await hallFile(e.hall);
      const [venue] = await tx
        .select()
        .from(venues)
        .where(and(eq(venues.name, name), eq(venues.commune, commune)));
      if (!venue)
        throw new Error(`Salle introuvable : ${name}. Rien n'a été créé.`);
      const names = e.sectors ?? NAMES;
      const zones: Zones = e.sectors
        ? Object.fromEntries(
            venue.plan.rings.flatMap((ring, k) =>
              ring.blocks.map((b) => [b.id, (b.rows ?? [0]).map(() => k)]),
            ),
          )
        : demoZones(e.hall, venue.plan);
      const room = capacities(venue.plan, zones, names.length);
      const [event] = await tx
        .insert(events)
        .values({
          organizationId: found[0].id,
          venueId: venue.id,
          plan: venue.plan,
          zones,
          slug: e.slug,
          title: e.title,
          category: e.category,
          description: e.description,
          startsAt: new Date(e.starts),
          doorsAt: new Date(e.doors),
          coverFile: `${e.slug}.webp`,
          coverWidth: e.size[0],
          coverHeight: e.size[1],
          status: 'published',
          submittedAt: new Date(),
          publishedAt: new Date(),
        })
        .onConflictDoNothing()
        .returning();
      if (!event) {
        console.log(`${e.title} existe déjà : rien n'a été changé.`);
        continue;
      }
      await copyFile(
        `seed/3virgules/${e.cover}`,
        join(covers, `${e.slug}.webp`),
      );
      await tx.insert(ticketTypes).values(
        names.map((n, position) => ({
          eventId: event.id,
          position,
          name: n,
          priceXof: (e.prices ?? PRICES)[position],
          capacity: room[position],
          color: COLORS[position],
        })),
      );
      console.log(
        `${e.title} créé pour ${found[0].name} : https://8tickets.com/evenement/${e.slug}`,
      );
    }
  });
} finally {
  await pool.end();
}
