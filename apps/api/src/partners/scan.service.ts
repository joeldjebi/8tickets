import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { DB, type Database } from '../db/db.module.js';
import { events, partnerEvents, partners, partnerScans } from '../db/schema.js';
import { GateService, opening, type ScanResult } from '../gate/gate.service.js';
import { digest } from './key.js';
import type { PartnerScanDto, PartnerScansQuery } from './partners.dto.js';

const hour = (d: Date) => d.toISOString().slice(11, 16).replace(':', ' h ');

export interface Answer {
  entrer: boolean;
  raison: string;
  message: string;
  place?: string;
  categorie?: string;
  essai?: true;
  /** Numéro du scan dans l'historique. */
  scan?: string;
}

/** Une demande renvoyée après une coupure n'apparaît qu'une fois. */
const REPLAY_MS = 60_000;
const DAY = 86_400_000;

/** Nos décisions, avec des mots que l'agent peut lire tels quels. */
const say = (r: ScanResult): Answer => {
  const found = {
    ...(r.place && { place: r.place }),
    ...(r.category && { categorie: r.category }),
  };
  const no = (raison: string, message: string) => ({
    entrer: false,
    raison,
    message,
    ...found,
  });
  switch (r.status) {
    case 'ok':
      return { entrer: true, raison: 'valide', message: 'Bienvenue', ...found };
    case 'used':
      return no(
        'deja_utilise',
        r.usedAt
          ? `Déjà entré à ${hour(new Date(r.usedAt))}, ${r.gate}`
          : 'Ce billet est déjà entré',
      );
    case 'other':
      return no(
        'autre_evenement',
        `Billet pour un autre événement : ${r.event}`,
      );
    case 'stale':
      return no(
        'code_perime',
        'QR code trop ancien. Demandez le billet ouvert sur le téléphone, pas une capture d’écran.',
      );
    case 'moved':
      return no(
        'autre_telephone',
        'Ce billet est maintenant sur un autre téléphone.',
      );
    case 'copy':
      return no(
        'copie',
        'Ancien QR code. Demandez le billet ouvert sur le téléphone.',
      );
    case 'essai':
      return no('pas_ouvert', 'Bon billet, mais le contrôle n’est pas ouvert.');
    default:
      return no('inconnu', 'Billet inconnu ou non payé.');
  }
};

/** Codes de la documentation. Ils ne répondent qu'avec « essai » : un visiteur ne peut pas s'en servir. */
const SEAT = { place: 'Bloc A, rang 3, siège 12', category: 'VIP' };
const TESTS: Record<string, Omit<ScanResult, 'id'>> = {
  'TEST-VALIDE': { status: 'ok', ...SEAT },
  'TEST-DEJA-UTILISE': {
    status: 'used',
    ...SEAT,
    usedAt: new Date('2026-01-01T19:42:00Z'),
    gate: 'Porte B',
  },
  'TEST-AUTRE-EVENEMENT': { status: 'other', event: 'Lagune Jazz' },
  'TEST-CODE-PERIME': { status: 'stale', ...SEAT },
  'TEST-AUTRE-TELEPHONE': { status: 'moved', ...SEAT },
  'TEST-COPIE': { status: 'copy', ...SEAT },
  'TEST-PAS-OUVERT': { status: 'essai', ...SEAT },
  'TEST-INCONNU': { status: 'unknown' },
};

/** La seule porte ouverte aux partenaires : « ce billet peut-il entrer ? ». */
@Injectable()
export class PartnerScanService {
  private readonly log = new Logger('Scans des partenaires');
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly gates: GateService,
  ) {}

  /** Le partenaire qui tient cette clé. */
  private async who(header: string | undefined) {
    const key = /^Bearer (8t_[\w-]{43})$/i.exec(header?.trim() ?? '')?.[1];
    const [partner] = key
      ? await this.db
          .select()
          .from(partners)
          .where(eq(partners.keyHash, digest(key)))
      : [];
    if (!partner)
      throw new UnauthorizedException(
        'Clé absente ou inconnue. Envoyez l’en-tête « Authorization: Bearer 8t_… ».',
      );
    if (partner.blockedAt)
      throw new ForbiddenException('Cet accès est coupé. Écrivez à 8Tickets.');
    return partner;
  }

  async scan(header: string | undefined, dto: PartnerScanDto): Promise<Answer> {
    const partner = await this.who(header);
    if (dto.essai) {
      const test = TESTS[dto.code];
      return test
        ? { ...say({ id: '', ...test }), essai: true }
        : {
            entrer: false,
            raison: 'essai',
            message:
              'Mode essai : seuls les codes de test répondent. Retirez « essai » pour scanner de vrais billets.',
            essai: true,
          };
    }
    await this.db
      .update(partners)
      .set({ lastUsedAt: new Date() })
      .where(eq(partners.id, partner.id));
    const event = await this.event(partner, dto.evenement);
    const answer: Answer = event
      ? say(
          await this.gates.partnerScan(
            event.id,
            partner,
            dto.code,
            dto.id && uuidOf(partner.id, dto.id, dto.code),
          ),
        )
      : {
          entrer: false,
          raison: 'pas_ouvert',
          message: 'Aucun contrôle n’est ouvert en ce moment pour votre accès.',
        };
    return this.keep(partner.id, event?.id ?? null, dto, answer);
  }

  /** Garde le scan. S'il ne peut pas l'être, la porte répond quand même. */
  private async keep(
    partnerId: string,
    eventId: string | null,
    dto: PartnerScanDto,
    answer: Answer,
  ): Promise<Answer> {
    const row = {
      partnerId,
      eventId,
      ref: dto.id ?? null,
      accepted: answer.entrer,
      reason: answer.raison,
      message: answer.message,
      seat: answer.place ?? null,
      category: answer.categorie ?? null,
      data: dto.data ?? null,
    };
    try {
      const [seen] = dto.id
        ? await this.db
            .select({ id: partnerScans.id })
            .from(partnerScans)
            .where(
              and(
                eq(partnerScans.partnerId, partnerId),
                eq(partnerScans.ref, dto.id),
                eq(partnerScans.reason, row.reason),
                row.seat
                  ? eq(partnerScans.seat, row.seat)
                  : isNull(partnerScans.seat),
                gt(partnerScans.createdAt, new Date(Date.now() - REPLAY_MS)),
              ),
            )
            .limit(1)
        : [];
      if (seen) return { ...answer, scan: seen.id };
      const [made] = await this.db
        .insert(partnerScans)
        .values(row)
        .returning({ id: partnerScans.id });
      return { ...answer, scan: made.id };
    } catch (e) {
      this.log.error(`Scan non gardé : ${String(e)}`);
      return answer;
    }
  }

  /** Les scans de ce partenaire, et seulement les siens, du plus récent au plus ancien. */
  async history(header: string | undefined, f: PartnerScansQuery) {
    const partner = await this.who(header);
    const page = f.page ?? 1;
    const size = f.parPage ?? 50;
    const from = f.du && dateOf(f.du, '« du »');
    const to = f.au && dateOf(f.au, '« au »');
    const where = and(
      eq(partnerScans.partnerId, partner.id),
      f.evenement ? eq(events.slug, f.evenement) : undefined,
      f.entrer ? eq(partnerScans.accepted, f.entrer === 'true') : undefined,
      f.raison ? eq(partnerScans.reason, f.raison) : undefined,
      f.categorie ? eq(partnerScans.category, f.categorie) : undefined,
      f.id ? eq(partnerScans.ref, f.id) : undefined,
      from ? gte(partnerScans.createdAt, from) : undefined,
      // Un jour seul compte en entier.
      to
        ? lt(
            partnerScans.createdAt,
            f.au!.length === 10 ? new Date(to.getTime() + DAY) : to,
          )
        : undefined,
      f.data !== undefined
        ? sql`${partnerScans.data} @> ${JSON.stringify(f.data)}::jsonb`
        : undefined,
    );
    const [rows, [n]] = await Promise.all([
      this.db
        .select({ s: partnerScans, slug: events.slug, title: events.title })
        .from(partnerScans)
        .leftJoin(events, eq(events.id, partnerScans.eventId))
        .where(where)
        .orderBy(desc(partnerScans.createdAt), desc(partnerScans.id))
        .limit(size)
        .offset((page - 1) * size),
      this.db
        .select({
          total: count(),
          entres:
            sql<number>`count(*) filter (where ${partnerScans.accepted})`.mapWith(
              Number,
            ),
        })
        .from(partnerScans)
        .leftJoin(events, eq(events.id, partnerScans.eventId))
        .where(where),
    ]);
    return {
      total: n.total,
      entres: n.entres,
      refuses: n.total - n.entres,
      page,
      parPage: size,
      pages: Math.max(1, Math.ceil(n.total / size)),
      scans: rows.map(({ s, slug, title }) => ({
        scan: s.id,
        id: s.ref,
        date: s.createdAt,
        evenement: slug,
        titre: title,
        entrer: s.accepted,
        raison: s.reason,
        message: s.message,
        place: s.seat,
        categorie: s.category,
        data: s.data,
      })),
    };
  }

  /** L'événement demandé, sinon le seul qui est ouvert. */
  private async event(
    partner: typeof partners.$inferSelect,
    slug: string | undefined,
  ) {
    const allowed = await this.db
      .select({
        id: events.id,
        slug: events.slug,
        title: events.title,
        startsAt: events.startsAt,
        doorsAt: events.doorsAt,
      })
      .from(events)
      .where(
        and(
          eq(events.status, 'published'),
          slug ? eq(events.slug, slug) : undefined,
          or(
            partner.allEvents ? eq(events.status, 'published') : undefined,
            exists(
              this.db
                .select()
                .from(partnerEvents)
                .where(
                  and(
                    eq(partnerEvents.partnerId, partner.id),
                    eq(partnerEvents.eventId, events.id),
                  ),
                ),
            ),
          ),
        ),
      )
      .orderBy(asc(events.startsAt));
    if (slug) {
      if (!allowed.length)
        throw new BadRequestException(
          'Votre accès ne permet pas de scanner cet événement.',
        );
      return allowed[0];
    }
    const open = allowed.filter((e) => opening(e).isOpen);
    if (open.length > 1)
      throw new ConflictException({
        statusCode: 409,
        message:
          'Plusieurs événements sont ouverts. Précisez « evenement » dans votre demande.',
        evenements: open.map((e) => ({ evenement: e.slug, titre: e.title })),
      });
    return open[0];
  }
}

const dateOf = (text: string, name: string) => {
  // Sans fuseau, c'est l'heure d'Abidjan, donc UTC.
  const zoned = /T.*(Z|[+-]\d\d:\d\d)$/.test(text);
  const d = new Date(text.length > 10 && !zoned ? `${text}Z` : text);
  if (Number.isNaN(d.getTime()))
    throw new BadRequestException(`${name} n’est pas une date valable.`);
  return d;
};

/** Même partenaire, même numéro, même billet : même identifiant chez nous. */
const uuidOf = (...parts: string[]) => {
  const h = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
