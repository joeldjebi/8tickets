import { Inject, Injectable, Logger } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import type { CurrentUser } from '../auth/auth.service.js';
import { DB, type Database } from '../db/db.module.js';
import {
  audit,
  type Change,
  events,
  organizations,
  paymentMethods,
  paymentProviders,
  placeCommune,
  placeName,
  providerMethods,
  settings,
  ticketTypes,
  venues,
} from '../db/schema.js';
import { describe, type Rules } from '../instalments/rules.js';
import type { UpdateRules } from '../installs/releases.rules.js';
import {
  type AnnounceRules,
  describe as describeAnnounce,
} from '../messages/announce.rules.js';
import {
  describeInsurance,
  type InsuranceRules,
} from '../insurance/insurance.rules.js';
import { describeResale, type ResaleRules } from '../resale/resale.rules.js';
import { METHODS } from '../payments/provider.js';

export type Topic =
  | 'evenement'
  | 'prix'
  | 'portes'
  | 'commission'
  | 'paiement'
  | 'argent'
  | 'equipe'
  | 'salle'
  | 'message'
  | 'app'
  | 'compte'
  | 'assurance';

type Snapshot = Map<string, string | null>;
type Who = Pick<CurrentUser, 'id' | 'name' | 'email' | 'role'>;
export interface Entry {
  topic: Topic;
  action: string;
  organizationId?: string | null;
  eventId?: string | null;
  changes?: Change[];
}

const PAGE = 40;
const STATUS: Record<string, string> = {
  draft: 'Brouillon',
  submitted: 'En attente',
  published: 'En ligne',
  rejected: 'À corriger',
  cancelled: 'Annulé',
};
const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
const when = (d: Date | null) =>
  d &&
  `${d.toISOString().slice(0, 10).split('-').reverse().join('/')} à ${d.toISOString().slice(11, 16).replace(':', ' h ')}`;
const yes = (v: boolean | null | undefined, on: string, off: string) =>
  v === null || v === undefined ? 'Réglage général' : v ? on : off;
const percent = (bp: number | null | undefined) =>
  bp === null || bp === undefined ? null : `${bp / 100} %`.replace('.', ',');

/** Garde une trace des gestes qui comptent : qui, quand, et la valeur avant et après. */
@Injectable()
export class AuditService {
  private readonly log = new Logger('Historique');
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Un historique en panne ne doit pas empêcher de travailler. */
  async write(user: Who, e: Entry) {
    try {
      await this.db.insert(audit).values({
        userId: user.id,
        name: user.name,
        email: user.email,
        staff: user.role !== 'organizer',
        organizationId: e.organizationId ?? null,
        eventId: e.eventId ?? null,
        topic: e.topic,
        action: e.action,
        changes: e.changes ?? [],
      });
    } catch (error) {
      this.log.error(`« ${e.action} » non enregistré : ${String(error)}`);
    }
  }

  /** Fait le geste, puis note ce qu'il a changé sur l'événement. Rien n'a changé : rien n'est noté. */
  async event<T>(
    user: Who,
    id: string,
    topic: Topic,
    action: string,
    run: () => Promise<T>,
  ): Promise<T> {
    const before = await this.snapshot(id);
    const result = await run();
    const after = await this.snapshot(id);
    const changes = diff(before.values, after.values);
    if (changes.length)
      await this.write(user, {
        topic:
          topic === 'evenement' &&
          changes.some((c) => c.what.startsWith('Prix'))
            ? 'prix'
            : topic,
        action,
        organizationId: after.organizationId,
        eventId: id,
        changes,
      });
    return result;
  }

  /** La même chose pour un réglage qui vaut pour toute une structure. */
  async structure<T>(
    user: Who,
    id: string,
    topic: Topic,
    action: string,
    run: () => Promise<T>,
  ): Promise<T> {
    const read = async (): Promise<Snapshot> => {
      const [g] = await this.db
        .select({ bp: organizations.commissionBp })
        .from(organizations)
        .where(eq(organizations.id, id));
      return new Map([
        ['Commission de l’organisateur', percent(g?.bp) ?? 'Taux par défaut'],
      ]);
    };
    const before = await read();
    const result = await run();
    const changes = diff(before, await read());
    if (changes.length)
      await this.write(user, { topic, action, organizationId: id, changes });
    return result;
  }

  /** La même chose pour les réglages généraux. */
  async settings<T>(
    user: Who,
    topic: Topic,
    action: string,
    run: () => Promise<T>,
  ): Promise<T> {
    const before = await this.general();
    const result = await run();
    const changes = diff(before, await this.general());
    if (changes.length) await this.write(user, { topic, action, changes });
    return result;
  }

  private async snapshot(id: string) {
    const [row] = await this.db
      .select({ event: events, venue: placeName, commune: placeCommune })
      .from(events)
      .leftJoin(venues, eq(venues.id, events.venueId))
      .where(eq(events.id, id));
    // Introuvable : le geste lui-même le dira.
    if (!row) return { organizationId: null, values: new Map() as Snapshot };
    const { event: e } = row;
    const types = await this.db
      .select()
      .from(ticketTypes)
      .where(eq(ticketTypes.eventId, id))
      .orderBy(asc(ticketTypes.position));
    const values: Snapshot = new Map([
      ['Titre', e.title],
      ['Type', e.category],
      ['Description', e.description],
      ['Date', when(e.startsAt)],
      ['Ouverture des portes', when(e.doorsAt)],
      ['Lieu', `${row.venue}, ${row.commune}`],
      ['Affiche', e.coverFile],
      ...types.flatMap((t): [string, string][] => [
        [`Prix « ${t.name} »`, t.priceXof ? francs(t.priceXof) : 'Gratuit'],
        [`Places « ${t.name} »`, String(t.capacity)],
      ]),
      ['Plan des catégories', JSON.stringify(e.zones)],
      ['Places papier', JSON.stringify(e.paper)],
      [
        'Entrées et sorties',
        e.portes &&
          (e.portes
            .map(
              (p) =>
                `${p.nom}${p.pour ? ` (${p.pour.map((i) => types[i]?.name).join(', ')})` : ''}`,
            )
            .join(' ; ') ||
            'Aucune'),
      ],
      ['État', STATUS[e.status]],
      ['Motif', e.cancelReason ?? e.rejectionReason],
      ['Vente', e.salesOpen ? 'Ouverte' : 'Fermée'],
      ['Ouverture de la vente', when(e.salesOpenAt)],
      ['À la une', e.featured ? 'Oui' : 'Non'],
      ['Commission', percent(e.commissionBp) ?? 'Pas de taux propre'],
      [
        'Billets sans commission',
        e.freeMax === null ? 'Plafond général' : `${e.freeMax} au plus`,
      ],
      ...types.map((t): [string, string] => [
        `Plusieurs fois « ${t.name} »`,
        t.instalments === 'reserved'
          ? 'Avec place gardée'
          : t.instalments === 'free'
            ? 'Sans réservation'
            : 'Non',
      ]),
      ...(e.instalmentRules
        ? describe(e.instalmentRules)
        : [['Paiement en plusieurs fois', 'Règles générales']]),
      [
        'Revente de billets',
        e.resale
          ? 'Ouverte'
          : e.resaleBlocked
            ? 'Coupée par 8Tickets'
            : 'Fermée',
      ],
      ['Assurance', e.insuranceOff ? 'Coupée' : 'Réglage général'],
      ['Réductions', yes(e.promosAllowed, 'Autorisées', 'Interdites')],
      ['E-mail du client', yes(e.emailRequired, 'Obligatoire', 'Facultatif')],
      ['Billets', yes(e.secured, 'Renforcés', 'Classiques')],
      [
        'QR code affiché',
        e.revealHours === null
          ? 'Réglage général'
          : `${e.revealHours} h avant les portes`,
      ],
    ] as [string, string | null][]);
    return { organizationId: e.organizationId, values };
  }

  private async general() {
    const [on, routes, cuts, keys] = await Promise.all([
      this.db.select().from(paymentProviders),
      this.db.select().from(paymentMethods),
      this.db.select().from(providerMethods),
      this.db.select().from(settings),
    ]);
    const act = (v: boolean) => (v ? 'Actif' : 'Coupé');
    const name = (code: string) =>
      (METHODS as Record<string, string>)[code] ?? code;
    const values: Snapshot = new Map();
    for (const p of on) values.set(`Prestataire ${p.code}`, act(p.enabled));
    for (const m of routes) {
      values.set(name(m.method), act(m.enabled));
      values.set(
        `${name(m.method)} : prestataire`,
        m.provider ?? 'Automatique',
      );
      values.set(`${name(m.method)} : nom`, m.label ?? name(m.method));
      values.set(
        `${name(m.method)} : logo`,
        m.logoFile ? `Personnalisé (${m.logoFile.slice(0, 8)})` : 'D’origine',
      );
      if (m.position !== null)
        values.set(`${name(m.method)} : place`, `${m.position + 1}`);
    }
    values.set(
      'Page de paiement',
      routes.length === Object.keys(METHODS).length &&
        routes.every((m) => !m.showLabel)
        ? 'Logos seuls'
        : 'Logo et nom',
    );
    for (const c of cuts)
      values.set(`${name(c.method)} chez ${c.provider}`, act(c.enabled));
    for (const { key, enabled, value, data } of keys) {
      if (key === 'commission_bp')
        values.set('Commission par défaut', percent(value));
      else if (key === 'free_max')
        values.set('Billets sans commission par événement', `${value} au plus`);
      else if (key === 'promos')
        values.set('Réductions', enabled ? 'Autorisées' : 'Interdites');
      else if (key === 'email_required')
        values.set('E-mail du client', enabled ? 'Obligatoire' : 'Facultatif');
      else if (key === 'new_events' && data)
        for (const [what, v] of describeAnnounce(data as AnnounceRules))
          values.set(what, v);
      else if (key === 'app_updates' && data) {
        const d = data as UpdateRules;
        values.set('Mise à jour mineure', `toutes les ${d.minorHours} h`);
        values.set('Mise à jour moyenne', `toutes les ${d.mediumHours} h`);
      } else if (key === 'instalments' && data)
        for (const [what, v] of describe(data as Rules)) values.set(what, v);
      else if (key === 'resale' && data)
        for (const [what, v] of describeResale(data as ResaleRules))
          values.set(what, v);
      else if (key === 'insurance' && data)
        for (const [what, v] of describeInsurance(data as InsuranceRules))
          values.set(what, v);
      else if (key === 'ticket_security') {
        values.set('Billets', enabled ? 'Renforcés' : 'Classiques');
        values.set('QR code affiché', `${value ?? 6} h avant les portes`);
      }
    }
    return values;
  }

  /** `organizationId` limite à une structure : elle voit « 8Tickets », pas le nom de l'employé. */
  async list(
    f: {
      page?: number;
      q?: string;
      topic?: string;
      org?: string;
      event?: string;
    },
    organizationId?: string,
  ) {
    const page = f.page ?? 1;
    const org = organizationId ?? f.org;
    const like = f.q && `%${f.q.replace(/[\\%_]/g, '\\$&')}%`;
    const from = sql`
        from audit a
        left join organizations g on g.id = a.organization_id
        left join events e on e.id = a.event_id
       where true
         ${org ? sql`and a.organization_id = ${org}` : sql``}
         ${f.event ? sql`and a.event_id = ${f.event}` : sql``}
         ${f.topic ? sql`and a.topic = ${f.topic}` : sql``}
         ${
           like
             ? sql`and (a.action ilike ${like} or e.title ilike ${like}
                 ${organizationId ? sql`or (not a.staff and a.name ilike ${like})` : sql`or a.name ilike ${like} or a.email ilike ${like} or g.name ilike ${like}`})`
             : sql``
         }`;
    const [list, [{ total }]] = await Promise.all([
      this.db
        .execute<{ staff: boolean; name: string; email: string | null }>(
          sql`select a.id, a.name, a.email, a.staff, a.topic, a.action, a.changes,
                     to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at,
                     a.event_id as "eventId", e.title as event,
                     a.organization_id as "orgId", g.name as organization
                ${from} order by a.created_at desc, a.id limit ${PAGE} offset ${(page - 1) * PAGE}`,
        )
        .then((r) => r.rows),
      this.db
        .execute<{ total: number }>(sql`select count(*)::int as total ${from}`)
        .then((r) => r.rows),
    ]);
    return {
      list: organizationId
        ? list.map((a) =>
            a.staff ? { ...a, name: '8Tickets', email: null } : a,
          )
        : list,
      page,
      total,
      pages: Math.max(1, Math.ceil(total / PAGE)),
    };
  }

  async organization(eventId: string) {
    const [row] = await this.db
      .select({ id: organizations.id })
      .from(events)
      .innerJoin(organizations, eq(organizations.id, events.organizationId))
      .where(eq(events.id, eventId));
    return row?.id ?? null;
  }
}

/** Trop long ou illisible tel quel : on dit seulement que cela a changé. */
const OPAQUE = new Set([
  'Affiche',
  'Plan des catégories',
  'Places papier',
  'Description',
]);
function diff(before: Snapshot, after: Snapshot): Change[] {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((k) => (before.get(k) ?? null) !== (after.get(k) ?? null))
    .map((what) =>
      OPAQUE.has(what)
        ? { what, before: null, after: 'Modifié' }
        : {
            what,
            before: before.get(what) ?? null,
            after: after.get(what) ?? null,
          },
    );
}
