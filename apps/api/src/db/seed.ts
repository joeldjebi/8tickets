import * as argon2 from 'argon2';
import { drizzle } from 'drizzle-orm/node-postgres';
import { and, eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import {
  events,
  orders,
  orderSeats,
  organizations,
  paymentProviders,
  ticketTypes,
  users,
  venues,
} from './schema.js';
import { capacities, COLORS } from '../halls/plan.js';
import { DEMO, demoSold, demoZones, hallFile, HALLS, NAMES } from './demo.js';

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} manque dans apps/api/.env`);
  return value;
};
if (process.env.NODE_ENV === 'production')
  throw new Error('Les données de démonstration ne vont pas en production.');

const pool = new pg.Pool({ connectionString: env('DATABASE_URL') });
const db = drizzle(pool);
await cp('seed/covers', join(env('STORAGE_DIR'), 'covers'), {
  recursive: true,
});

const adminHash = await argon2.hash(env('SEED_ADMIN_PASSWORD'));
const organizerHash = await argon2.hash(env('SEED_ORGANIZER_PASSWORD'));
await db.transaction(async (tx) => {
  // Le super admin a sa structure : les événements de démonstration sont à lui.
  const adminEmail = env('SEED_ADMIN_EMAIL');
  const [boss] = await tx
    .select()
    .from(users)
    .where(eq(users.email, adminEmail));
  const ownerId =
    boss?.organizationId ??
    (await tx.insert(organizations).values({ name: '8Tickets' }).returning())[0]
      .id;
  await tx
    .insert(users)
    .values({
      email: adminEmail,
      organizationId: ownerId,
      name: 'Équipe 8Tickets',
      role: 'super_admin',
      passwordHash: adminHash,
    })
    .onConflictDoUpdate({
      target: users.email,
      set: {
        passwordHash: adminHash,
        role: 'super_admin',
        organizationId: ownerId,
      },
    });

  const email = env('SEED_ORGANIZER_EMAIL');
  const [existing] = await tx
    .select()
    .from(users)
    .where(eq(users.email, email));
  if (existing) {
    await tx
      .update(users)
      .set({ passwordHash: organizerHash })
      .where(eq(users.email, email));
  } else {
    const [org] = await tx
      .insert(organizations)
      .values({ name: 'Babi Productions' })
      .returning();
    await tx.insert(users).values({
      email,
      name: 'Organisateur de démonstration',
      passwordHash: organizerHash,
      organizationId: org.id,
    });
  }

  // Plans provisoires, d'après des photos, à vérifier avec chaque salle.
  for (const hall of HALLS)
    await tx
      .insert(venues)
      .values(await hallFile(hall))
      .onConflictDoNothing();

  for (const e of DEMO) {
    const { name, commune } = await hallFile(e.hall);
    const [venue] = await tx
      .select()
      .from(venues)
      .where(and(eq(venues.name, name), eq(venues.commune, commune)));
    // La salle a été renommée ou retirée : on ne la recrée pas.
    if (!venue) continue;
    const [created] = await tx
      .insert(events)
      .values({
        organizationId: ownerId,
        venueId: venue.id,
        plan: venue.plan,
        zones: demoZones(e.hall, venue.plan),
        slug: e.slug,
        title: e.title,
        category: e.category,
        description: e.description,
        startsAt: new Date(e.starts),
        doorsAt: new Date(e.doors),
        coverFile: `demo-${e.slug}.svg`,
        coverWidth: e.size[0],
        coverHeight: e.size[1],
        status: 'published',
        publishedAt: new Date(),
        // Visibles, mais pas à vendre.
        salesOpen: false,
      })
      .onConflictDoNothing()
      .returning();
    // Un événement déjà là garde sa salle et son plan.
    if (!created) continue;
    const event = created;
    const room = capacities(venue.plan, event.zones, NAMES.length);
    await tx.insert(ticketTypes).values(
      NAMES.map((n, position) => ({
        eventId: event.id,
        position,
        name: n,
        priceXof: e.prices[position],
        capacity: room[position],
        color: COLORS[position],
      })),
    );
    const token = `demo-${e.slug}-${randomBytes(12).toString('hex')}`;
    const seats = demoSold(e.slug, venue.plan, event.zones).map(
      ([seat, category]) => ({
        seat,
        category: NAMES[category],
        priceXof: e.prices[category],
      }),
    );
    const [order] = await tx
      .insert(orders)
      .values({
        token,
        eventId: event.id,
        status: 'paid',
        feeXof: 0,
        totalXof: seats.reduce((n, s) => n + s.priceXof, 0),
        expiresAt: new Date(),
        paidAt: new Date(),
      })
      .returning();
    await tx.insert(orderSeats).values(
      seats.map((s) => ({
        ...s,
        orderId: order.id,
        eventId: event.id,
        code: `DEMO${randomBytes(11).toString('hex').toUpperCase()}`,
      })),
    );
  }
  await tx
    .insert(paymentProviders)
    .values({ code: 'simulator', enabled: true })
    .onConflictDoNothing();
});
await pool.end();
console.log(
  'Comptes et événements de démonstration prêts. Mots de passe : apps/api/.env',
);
