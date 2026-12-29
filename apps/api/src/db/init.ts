// Première mise en ligne : le compte super admin et les salles, sans aucun événement fictif.
import * as argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { hallFile, HALLS } from './demo.js';
import { organizations, users, venues } from './schema.js';

const email = process.env.INIT_EMAIL?.trim().toLowerCase();
const password = process.env.INIT_PASSWORD;
if (!email?.includes('@')) throw new Error('INIT_EMAIL manque.');
if (!password || password.length < 10)
  throw new Error('INIT_PASSWORD : 10 caractères au minimum.');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool);
const created = await db.transaction(async (tx) => {
  const [boss] = await tx
    .select()
    .from(users)
    .where(eq(users.role, 'super_admin'));
  if (boss) return false;
  const [org] = await tx
    .insert(organizations)
    .values({ name: '8Tickets' })
    .returning();
  await tx.insert(users).values({
    email,
    name: 'Équipe 8Tickets',
    role: 'super_admin',
    organizationId: org.id,
    passwordHash: await argon2.hash(password),
  });
  // Plans provisoires, à vérifier avec chaque salle.
  for (const hall of HALLS)
    await tx
      .insert(venues)
      .values(await hallFile(hall))
      .onConflictDoNothing();
  return true;
});
await pool.end();
console.log(
  created
    ? 'Compte super admin et salles créés.'
    : 'Un super admin existe déjà : rien n’a été changé.',
);
