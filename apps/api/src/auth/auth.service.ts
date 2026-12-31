import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import * as argon2 from 'argon2';
import { and, count, eq, gt, lt, ne, sql } from 'drizzle-orm';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { DB, type Database } from '../db/db.module.js';
import {
  type Access,
  insurers,
  organizations,
  passwordResets,
  sessions,
  signups,
  users,
} from '../db/schema.js';
import { CodeMail, WelcomeMail } from '../mail/mails.js';
import { PasswordChangedMail, ResetMail } from '../mail/mails-gestion.js';
import type {
  LoginDto,
  PasswordDto,
  RegisterDto,
  ResetDto,
  VerifyDto,
} from './auth.dto.js';

export const SESSION_MS = 30 * 24 * 3600 * 1000;
const CODE_MS = 15 * 60_000;
const CODE_ATTEMPTS = 5;
const CODES_PER_HOUR = 5;
const TAKEN = 'Un compte existe déjà avec cette adresse.';
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export interface CurrentUser {
  id: string;
  email: string;
  name: string;
  role: 'organizer' | 'admin' | 'super_admin' | 'insurer';
  /** Toujours `owner` pour un super admin, jamais pour un `admin`. */
  access: Access;
  organizationId: string | null;
  insurerId: string | null;
  /** Nom de sa structure, ou de sa compagnie d'assurance. */
  organization: string | null;
}

@Injectable()
export class AuthService {
  /** Vérifié quand l'adresse est inconnue, pour que la réponse prenne le même temps. */
  private readonly decoy = argon2.hash(randomBytes(16).toString('hex'));

  private readonly log = new Logger('Comptes');

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly audit: AuditService,
  ) {}

  /** Première étape : envoie un code à l'adresse. Le compte n'est pas encore créé. */
  async register(dto: RegisterDto) {
    const { email, name, organization } = dto;
    const [taken] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    if (taken) throw new ConflictException(TAKEN);
    // Les codes d'il y a plus d'une heure ne servent plus, pas même à compter.
    const hourAgo = new Date(Date.now() - 3_600_000);
    await this.db.delete(signups).where(lt(signups.createdAt, hourAgo));
    const [{ sent }] = await this.db
      .select({ sent: count() })
      .from(signups)
      .where(eq(signups.email, email));
    if (sent >= CODES_PER_HOUR)
      throw new HttpException(
        'Trop de codes demandés pour cette adresse. Réessayez dans une heure.',
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const id = randomUUID();
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    await this.db.insert(signups).values({
      id,
      email,
      name,
      organization,
      passwordHash: await argon2.hash(dto.password),
      codeHash: digest(`${id}:${code}`),
      expiresAt: new Date(Date.now() + CODE_MS),
    });
    try {
      await this.mailer.send(CodeMail, {
        to: { name, address: email },
        data: { name, code, minutes: CODE_MS / 60_000 },
      });
    } catch (e) {
      this.log.error(`Code d'inscription non envoyé : ${String(e)}`);
      await this.db.delete(signups).where(eq(signups.id, id));
      throw new HttpException(
        'L’e-mail n’est pas parti. Vérifiez l’adresse, puis réessayez.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return { id };
  }

  /** Seconde étape : le bon code crée le compte et ouvre la session. */
  async verify({ id, code }: VerifyDto) {
    // L'essai est compté avant d'être jugé : des envois simultanés n'en gagnent pas.
    const [pending] = await this.db
      .update(signups)
      .set({ attempts: sql`${signups.attempts} + 1` })
      .where(
        and(
          eq(signups.id, id),
          lt(signups.attempts, CODE_ATTEMPTS),
          gt(signups.expiresAt, new Date()),
        ),
      )
      .returning();
    if (!pending)
      throw new BadRequestException(
        'Ce code n’est plus valable. Demandez-en un nouveau.',
      );
    if (pending.codeHash !== digest(`${id}:${code}`))
      throw new BadRequestException('Ce code n’est pas le bon.');

    const { email, name, passwordHash } = pending;
    const userId = await this.db.transaction(async (tx) => {
      const [org] = await tx
        .insert(organizations)
        .values({ name: pending.organization })
        .returning();
      const [user] = await tx
        .insert(users)
        .values({ email, name, passwordHash, organizationId: org.id })
        .onConflictDoNothing()
        .returning();
      if (!user) throw new ConflictException(TAKEN);
      await tx.delete(signups).where(eq(signups.email, email));
      return user.id;
    });
    // Le compte est créé : un e-mail de bienvenue perdu ne doit rien bloquer.
    void this.mailer
      .send(WelcomeMail, {
        to: { name, address: email },
        data: { name, organization: pending.organization, email },
      })
      .catch((e) => this.log.error(`Bienvenue non envoyée : ${String(e)}`));
    return this.open(userId);
  }

  async login(dto: LoginDto) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, dto.email));
    const ok = await argon2.verify(
      user?.passwordHash ?? (await this.decoy),
      dto.password,
    );
    if (!user || !ok)
      throw new UnauthorizedException('Adresse ou mot de passe incorrect.');
    await this.db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    return this.open(user.id);
  }

  logout(token: string) {
    return this.db
      .delete(sessions)
      .where(eq(sessions.tokenHash, digest(token)));
  }

  async userFor(token: string): Promise<CurrentUser | null> {
    const [row] = await this.db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        access: users.access,
        organizationId: users.organizationId,
        insurerId: users.insurerId,
        organization: sql<
          string | null
        >`coalesce(${organizations.name}, ${insurers.name})`,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .leftJoin(organizations, eq(organizations.id, users.organizationId))
      .leftJoin(insurers, eq(insurers.id, users.insurerId))
      .where(
        and(
          eq(sessions.tokenHash, digest(token)),
          gt(sessions.expiresAt, new Date()),
        ),
      );
    if (!row) return null;
    const { access } = row;
    return {
      ...row,
      access:
        row.role === 'super_admin'
          ? 'owner'
          : row.role === 'admin' && access === 'owner'
            ? 'assistant'
            : access,
    };
  }

  // ---------- Mot de passe ----------
  /** Même réponse, aussi vite, que l'adresse ait un compte ou non. */
  forgot(email: string) {
    const id = randomUUID();
    void this.sendReset(id, email).catch((e) =>
      this.log.error(`Code de mot de passe non envoyé : ${String(e)}`),
    );
    return { id };
  }

  private async sendReset(id: string, email: string) {
    const [user] = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.email, email));
    if (!user) return;
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const sent = await this.db.transaction(async (tx) => {
      // Une demande à la fois par personne : la limite tient même sous des appels simultanés.
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, user.id))
        .for('update');
      const mine = eq(passwordResets.userId, user.id);
      await tx
        .delete(passwordResets)
        .where(
          and(
            mine,
            lt(passwordResets.createdAt, new Date(Date.now() - 3_600_000)),
          ),
        );
      const [{ asked }] = await tx
        .select({ asked: count() })
        .from(passwordResets)
        .where(mine);
      if (asked >= CODES_PER_HOUR) return false;
      await tx.insert(passwordResets).values({
        id,
        userId: user.id,
        codeHash: digest(`${id}:${code}`),
        expiresAt: new Date(Date.now() + CODE_MS),
      });
      return true;
    });
    if (sent)
      await this.mailer.send(ResetMail, {
        to: { name: user.name, address: email },
        data: { name: user.name, code, minutes: CODE_MS / 60_000 },
      });
  }

  /** Le bon code change le mot de passe, ferme toutes les connexions et en ouvre une nouvelle. */
  async reset({ id, code, password }: ResetDto) {
    const [asked] = await this.db
      .update(passwordResets)
      .set({ attempts: sql`${passwordResets.attempts} + 1` })
      .where(
        and(
          eq(passwordResets.id, id),
          lt(passwordResets.attempts, CODE_ATTEMPTS),
          gt(passwordResets.expiresAt, new Date()),
        ),
      )
      .returning();
    // Une adresse sans compte reçoit la même réponse qu'un mauvais code.
    if (!asked || asked.codeHash !== digest(`${id}:${code}`))
      throw new BadRequestException(
        'Ce code n’est pas le bon, ou n’est plus valable. Vérifiez-le ou demandez-en un nouveau.',
      );
    const passwordHash = await argon2.hash(password);
    const user = await this.db.transaction(async (tx) => {
      const [used] = await tx
        .delete(passwordResets)
        .where(eq(passwordResets.id, id))
        .returning();
      if (!used) throw new BadRequestException('Ce code a déjà servi.');
      await tx
        .delete(passwordResets)
        .where(eq(passwordResets.userId, used.userId));
      await tx.delete(sessions).where(eq(sessions.userId, used.userId));
      const [changed] = await tx
        .update(users)
        .set({ passwordHash })
        .where(eq(users.id, used.userId))
        .returning();
      return changed;
    });
    this.changed(user, 'Mot de passe oublié, puis changé');
    return this.open(user.id);
  }

  /** Redemande le mot de passe avant un geste sensible. */
  async confirm(me: CurrentUser, password: string) {
    const [user] = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, me.id));
    if (!user || !(await argon2.verify(user.passwordHash, password)))
      throw new BadRequestException('Ce mot de passe n’est pas le bon.');
  }

  /** En étant connecté : l'ancien mot de passe est demandé, les autres appareils sont déconnectés. */
  async change(me: CurrentUser, dto: PasswordDto, token: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, me.id));
    if (!(await argon2.verify(user.passwordHash, dto.current)))
      throw new BadRequestException('Le mot de passe actuel n’est pas le bon.');
    const passwordHash = await argon2.hash(dto.password);
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash }).where(eq(users.id, me.id));
      await tx
        .delete(sessions)
        .where(
          and(
            eq(sessions.userId, me.id),
            ne(sessions.tokenHash, digest(token)),
          ),
        );
    });
    this.changed(user, 'Mot de passe changé');
    return { ok: true };
  }

  private changed(user: typeof users.$inferSelect, action: string) {
    void this.audit.write(user, {
      topic: 'compte',
      action,
      organizationId: user.organizationId,
    });
    void this.mailer
      .send(PasswordChangedMail, {
        to: { name: user.name, address: user.email },
        data: { name: user.name },
      })
      .catch((e) => this.log.error(`Alerte non envoyée : ${String(e)}`));
  }

  async open(userId: string) {
    const token = randomBytes(32).toString('base64url');
    await this.db.insert(sessions).values({
      tokenHash: digest(token),
      userId,
      expiresAt: new Date(Date.now() + SESSION_MS),
    });
    return token;
  }
}
