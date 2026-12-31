import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import * as argon2 from 'argon2';
import { and, asc, count, eq, gt, isNull } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { AuthService, type CurrentUser } from '../auth/auth.service.js';
import { DB, type Database } from '../db/db.module.js';
import {
  type Access,
  insurers,
  invitations,
  organizations,
  users,
} from '../db/schema.js';
import { ACCESS, InvitationMail } from '../mail/mails-gestion.js';

const DAYS = 7;
const MAX = 30;
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const GONE = 'Cette invitation n’est plus valable. Demandez-en une nouvelle.';

/** L'équipe d'un organisateur, ou celle de 8Tickets quand le super admin regarde. */
@Injectable()
export class TeamService {
  private readonly log = new Logger('Équipe');
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly mailer: Mailer,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  private scope(me: CurrentUser) {
    if (me.role === 'insurer')
      return {
        org: null,
        insurer: me.insurerId,
        members: eq(users.insurerId, me.insurerId!),
        invited: eq(invitations.insurerId, me.insurerId!),
      };
    const org = me.role === 'super_admin' ? null : me.organizationId!;
    return {
      org,
      insurer: null,
      members: org
        ? and(eq(users.organizationId, org), eq(users.role, 'organizer'))
        : eq(users.role, 'admin'),
      invited: org
        ? eq(invitations.organizationId, org)
        : and(
            isNull(invitations.organizationId),
            isNull(invitations.insurerId),
          ),
    };
  }

  async list(me: CurrentUser) {
    const { members, invited, org, insurer } = this.scope(me);
    const house = !org && !insurer;
    const [people, waiting] = await Promise.all([
      this.db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          access: users.access,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(members)
        .orderBy(asc(users.createdAt)),
      this.db
        .select({
          id: invitations.id,
          email: invitations.email,
          access: invitations.access,
          expiresAt: invitations.expiresAt,
        })
        .from(invitations)
        .where(invited)
        .orderBy(asc(invitations.createdAt)),
    ]);
    const list = people.map((p) => ({
      ...p,
      // Les administrateurs d'avant les rôles sont des assistants.
      access:
        !house || p.access !== 'owner' ? p.access : ('assistant' as const),
      me: p.id === me.id,
    }));
    return {
      people: !house
        ? list
        : [
            {
              id: me.id,
              name: me.name,
              email: me.email,
              access: 'owner' as const,
              createdAt: null,
              me: true,
            },
            ...list,
          ],
      waiting: waiting.map((w) => ({
        ...w,
        expired: w.expiresAt <= new Date(),
      })),
    };
  }

  /** Une nouvelle invitation à la même adresse remplace l'ancienne. */
  async invite(me: CurrentUser, email: string, access: Access) {
    const { org, insurer, invited, members } = this.scope(me);
    this.allowed(me, access);
    const [taken] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    if (taken)
      throw new ConflictException(
        'Cette adresse a déjà un compte 8Tickets. Utilisez une autre adresse.',
      );
    const [[{ people }], [{ waiting }]] = await Promise.all([
      this.db.select({ people: count() }).from(users).where(members),
      this.db.select({ waiting: count() }).from(invitations).where(invited),
    ]);
    if (people + waiting >= MAX)
      throw new BadRequestException(`${MAX} personnes au maximum par équipe.`);
    const token = randomBytes(24).toString('base64url');
    const set = {
      access,
      tokenHash: digest(token),
      expiresAt: new Date(Date.now() + DAYS * 86_400_000),
    };
    await this.db
      .insert(invitations)
      .values({ organizationId: org, insurerId: insurer, email, ...set })
      .onConflictDoUpdate({
        target: [
          invitations.organizationId,
          invitations.insurerId,
          invitations.email,
        ],
        set,
      });
    try {
      await this.mailer.send(InvitationMail, {
        to: email,
        data: {
          from: me.name,
          team: org || insurer ? me.organization! : '8Tickets',
          insurer: !!insurer,
          access,
          token,
          days: DAYS,
        },
      });
    } catch (e) {
      this.log.error(`Invitation non envoyée : ${String(e)}`);
      await this.db
        .delete(invitations)
        .where(eq(invitations.tokenHash, set.tokenHash));
      throw new HttpException(
        'L’e-mail n’est pas parti. Vérifiez l’adresse, puis réessayez.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    await this.note(me, 'Personne invitée', [
      { what: 'E-mail', before: null, after: email },
      { what: 'Rôle', before: null, after: ACCESS[access].name },
    ]);
    return this.list(me);
  }

  async uninvite(me: CurrentUser, id: string) {
    const [gone] = await this.db
      .delete(invitations)
      .where(and(eq(invitations.id, id), this.scope(me).invited))
      .returning();
    if (gone)
      await this.note(me, 'Invitation annulée', [
        { what: 'E-mail', before: gone.email, after: null },
      ]);
    return this.list(me);
  }

  async setAccess(me: CurrentUser, id: string, access: Access) {
    this.allowed(me, access);
    const person = await this.person(me, id);
    await this.db.update(users).set({ access }).where(eq(users.id, id));
    if (person.access !== access)
      await this.note(me, 'Rôle changé', [
        {
          what: person.name,
          before: ACCESS[person.access].name,
          after: ACCESS[access].name,
        },
      ]);
    return this.list(me);
  }

  /** Le compte disparaît, et ses connexions avec lui. */
  async remove(me: CurrentUser, id: string) {
    const person = await this.person(me, id);
    await this.db.delete(users).where(eq(users.id, id));
    await this.note(me, 'Personne retirée', [
      { what: person.name, before: person.email, after: null },
    ]);
    return this.list(me);
  }

  /** Se retirer soi-même laisserait une structure sans responsable. */
  private async person(me: CurrentUser, id: string) {
    if (id === me.id)
      throw new BadRequestException(
        'Vous ne pouvez pas changer votre propre accès. Demandez à un autre responsable.',
      );
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), this.scope(me).members));
    if (!row)
      throw new NotFoundException('Cette personne n’est plus dans l’équipe.');
    return row;
  }

  private allowed(me: CurrentUser, access: Access) {
    if (
      (me.role === 'super_admin' && access === 'owner') ||
      // Chez une compagnie : le responsable, et ceux qui répondent aux demandes.
      (me.role === 'insurer' && access === 'accountant')
    )
      throw new BadRequestException('Choisissez un autre rôle.');
  }

  private note(
    me: CurrentUser,
    action: string,
    changes: { what: string; before: string | null; after: string | null }[],
  ) {
    return this.audit.write(me, {
      topic: 'equipe',
      action,
      organizationId: this.scope(me).org,
      changes,
    });
  }

  // ---------- Côté invité ----------
  private async find(token: string) {
    const [row] = await this.db
      .select({
        invitation: invitations,
        team: organizations.name,
        insurer: insurers.name,
      })
      .from(invitations)
      .leftJoin(organizations, eq(organizations.id, invitations.organizationId))
      .leftJoin(insurers, eq(insurers.id, invitations.insurerId))
      .where(
        and(
          eq(invitations.tokenHash, digest(token)),
          gt(invitations.expiresAt, new Date()),
        ),
      );
    if (!row) throw new NotFoundException(GONE);
    return row;
  }

  async read(token: string) {
    const { invitation: i, team, insurer } = await this.find(token);
    return {
      email: i.email,
      access: i.access,
      team: team ?? insurer ?? '8Tickets',
      ...(insurer && { insurer: true }),
    };
  }

  /** Le lien reçu prouve l'adresse : pas de code en plus. */
  async accept(token: string, name: string, password: string) {
    await this.find(token);
    const passwordHash = await argon2.hash(password);
    const user = await this.db.transaction(async (tx) => {
      // Effacée d'abord : un lien ne sert qu'une fois, même touché deux fois de suite.
      const [i] = await tx
        .delete(invitations)
        .where(
          and(
            eq(invitations.tokenHash, digest(token)),
            gt(invitations.expiresAt, new Date()),
          ),
        )
        .returning();
      if (!i) throw new NotFoundException(GONE);
      const [created] = await tx
        .insert(users)
        .values({
          email: i.email,
          name,
          passwordHash,
          access: i.access,
          role: i.insurerId
            ? 'insurer'
            : i.organizationId
              ? 'organizer'
              : 'admin',
          organizationId: i.organizationId,
          insurerId: i.insurerId,
        })
        .onConflictDoNothing()
        .returning();
      if (!created)
        throw new ConflictException(
          'Un compte existe déjà avec cette adresse. Connectez-vous.',
        );
      return created;
    });
    await this.audit.write(user, {
      topic: 'equipe',
      action: 'A rejoint l’équipe',
      organizationId: user.organizationId,
      changes: [
        { what: 'Rôle', before: null, after: ACCESS[user.access].name },
      ],
    });
    return this.auth.open(user.id);
  }
}
