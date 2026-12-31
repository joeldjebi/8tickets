import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  unique,
} from 'drizzle-orm/pg-core';
import type { Papier, Plan, PorteEvenement, Zones } from '../halls/plan.js';
import type { Cause, Mode, Rules } from '../instalments/rules.js';
import type { ClaimStatus, Cover } from '../insurance/insurance.rules.js';
import type { ResaleStatus } from '../resale/resale.rules.js';

const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum('user_role', [
  'organizer',
  'admin',
  'super_admin',
  /** Personne d'une compagnie d'assurance : elle a son propre espace. */
  'insurer',
]);
export const eventStatus = pgEnum('event_status', [
  'draft',
  'submitted',
  'published',
  'rejected',
  /** Définitif : billets refusés à l'entrée, paiements à rembourser. */
  'cancelled',
]);
/** `owner` : responsable. `assistant` : tout sauf l'argent et l'équipe. `accountant` : l'argent, en lecture. */
export type Access = 'owner' | 'assistant' | 'accountant';

export const organizations = pgTable(
  'organizations',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    /** Commission de 8Tickets en points de base, pour tous ses événements ; vide, le taux par défaut s'applique. */
    commissionBp: integer('commission_bp'),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'organizations_commission_range',
      sql`${t.commissionBp} is null or ${t.commissionBp} between 0 and 10000`,
    ),
  ],
);

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Toujours enregistré en minuscules. */
    email: text().notNull(),
    name: text().notNull(),
    passwordHash: text('password_hash').notNull(),
    role: userRole().notNull().default('organizer'),
    /** Ce que cette personne peut faire dans sa structure, ou dans l'équipe 8Tickets pour un `admin`. */
    access: text().$type<Access>().notNull().default('owner'),
    organizationId: uuid('organization_id').references(() => organizations.id),
    insurerId: uuid('insurer_id').references((): AnyPgColumn => insurers.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('users_email_idx').on(t.email),
    check(
      // Le super admin crée aussi des événements : il a sa propre structure.
      'users_creator_has_organization',
      sql`${t.role} = 'admin' or ${t.organizationId} is not null or ${t.insurerId} is not null`,
    ),
  ],
);

/** Inscriptions en attente du code envoyé par e-mail. Le compte n'existe qu'après. */
export const signups = pgTable(
  'signups',
  {
    /** Connu du seul navigateur qui s'inscrit : un autre ne peut pas finir à sa place. */
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull(),
    name: text().notNull(),
    organization: text().notNull(),
    passwordHash: text('password_hash').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('signups_email_idx').on(t.email, t.createdAt)],
);

/** Codes envoyés à ceux qui ont oublié leur mot de passe. */
export const passwordResets = pgTable(
  'password_resets',
  {
    /** Connu du seul navigateur qui a fait la demande. */
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('password_resets_user_idx').on(t.userId, t.createdAt)],
);

/** Personnes invitées dans une équipe. Le compte n'existe qu'une fois l'invitation acceptée. */
export const invitations = pgTable(
  'invitations',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Vide : l'équipe de 8Tickets. */
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    /** Rempli : l'équipe de cette compagnie d'assurance. */
    insurerId: uuid('insurer_id').references((): AnyPgColumn => insurers.id, {
      onDelete: 'cascade',
    }),
    email: text().notNull(),
    access: text().$type<Access>().notNull(),
    /** Empreinte du lien secret. */
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invitations_token_idx').on(t.tokenHash),
    unique('invitations_person')
      .on(t.organizationId, t.insurerId, t.email)
      .nullsNotDistinct(),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    /** Empreinte SHA-256 du jeton : la base ne contient jamais le jeton lui-même. */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/** Réponses aux questions de création, tant que l'événement n'est pas assez complet pour exister. Une seule par personne. */
export const eventDrafts = pgTable('event_drafts', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  answers: jsonb().$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Catalogue des salles, tenu par le super admin. */
export const venues = pgTable(
  'venues',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    commune: text().notNull(),
    plan: jsonb().$type<Plan>().notNull(),
    /** Plan vérifié avec la salle : sans cela, aucun événement n'y est publié. */
    confirmed: boolean().notNull().default(false),
    /** Les fiches d'un même bâtiment (sport, concert…) partagent ce numéro. */
    building: uuid().notNull().defaultRandom(),
    /** Retirée des listes ; rien n'est effacé, elle peut revenir. */
    hidden: boolean().notNull().default(false),
    /** Photo de repère pour dessiner le plan ; jamais montrée hors du super admin. */
    photo: text(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('venues_name_idx').on(t.name, t.commune)],
);

/** Salles absentes du catalogue, demandées par les organisateurs. */
export const hallRequests = pgTable('hall_requests', {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id),
  name: text().notNull(),
  commune: text().notNull(),
  note: text(),
  createdAt: createdAt(),
  doneAt: timestamp('done_at', { withTimezone: true }),
});

export const events = pgTable(
  'events',
  {
    id: uuid().primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** Absente pour un lieu hors catalogue : `placeName` et `placeCommune` le nomment. */
    venueId: uuid('venue_id').references(() => venues.id),
    placeName: text('place_name'),
    placeCommune: text('place_commune'),
    /** Copie du plan : les billets vendus restent valables si la salle change. */
    plan: jsonb().$type<Plan>().notNull(),
    zones: jsonb().$type<Zones>().notNull(),
    /** Places gardées pour des billets papier : absentes de la vente en ligne. */
    paper: jsonb().$type<Papier>().notNull().default({}),
    /** Portes réglées par l'organisateur ; vide, celles de la salle. */
    portes: jsonb().$type<PorteEvenement[]>(),
    slug: text().notNull(),
    title: text().notNull(),
    category: text().notNull(),
    description: text().notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    doorsAt: timestamp('doors_at', { withTimezone: true }).notNull(),
    coverFile: text('cover_file'),
    coverWidth: integer('cover_width'),
    coverHeight: integer('cover_height'),
    status: eventStatus().notNull().default('draft'),
    rejectionReason: text('rejection_reason'),
    /** Fermée, l'événement reste visible mais on ne peut plus y acheter de places. */
    salesOpen: boolean('sales_open').notNull().default(true),
    /** Vente fermée qui s'ouvrira seule à cette date. */
    salesOpenAt: timestamp('sales_open_at', { withTimezone: true }),
    /** Mis en avant en tête de l'agenda de l'app ; un seul à la fois. */
    featured: boolean().notNull().default(false),
    /** E-mail exigé à l'achat ; vide, le réglage général s'applique. */
    emailRequired: boolean('email_required'),
    /** Commission de 8Tickets en points de base (100 = 1 %) ; vide, celle de l'organisateur s'applique. */
    commissionBp: integer('commission_bp'),
    /** Billets sans commission permis (invitations et papier réunis) ; vide, le plafond général s'applique. */
    freeMax: integer('free_max'),
    /** L'organisateur peut-il faire des réductions ? Vide, le réglage général s'applique. */
    promosAllowed: boolean('promos_allowed'),
    /** Paiement en plusieurs fois : règles propres à l'événement ; vide, les règles générales s'appliquent. */
    instalmentRules: jsonb('instalment_rules').$type<Rules>(),
    /** Revente de billets entre clients, possible seulement si le super admin l'a ouverte en général. */
    resale: boolean().notNull().default(false),
    /** Coupée par le super admin : l'organisateur ne peut pas la rouvrir. */
    resaleBlocked: boolean('resale_blocked').notNull().default(false),
    /** Le super admin ne veut pas d'assurance pour cet événement. */
    insuranceOff: boolean('insurance_off').notNull().default(false),
    /** Billets renforcés (QR tournant, un seul téléphone) ; vide, le réglage général s'applique. */
    secured: boolean(),
    /** Heures entre l'apparition du QR code et l'ouverture des portes ; vide, le réglage général s'applique. */
    revealHours: integer('reveal_hours'),
    /** Dernier changement de `secured` ou du réglage général : les clients en sont prévenus un peu après. */
    protectionAt: timestamp('protection_at', { withTimezone: true }),
    /** Validé, en attente d'être annoncé aux téléphones qui veulent les nouveautés. */
    announceAt: timestamp('announce_at', { withTimezone: true }),
    /** Annoncé : une remise en ligne ne prévient pas une deuxième fois. */
    announcedAt: timestamp('announced_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    /** Dit aux acheteurs, tel quel. */
    cancelReason: text('cancel_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('events_slug_idx').on(t.slug),
    index('events_public_idx').on(t.status, t.startsAt),
    index('events_org_idx').on(t.organizationId),
    check(
      'events_has_place',
      sql`${t.venueId} is not null or (${t.placeName} is not null and ${t.placeCommune} is not null)`,
    ),
    check(
      'events_commission_range',
      sql`${t.commissionBp} is null or ${t.commissionBp} between 0 and 10000`,
    ),
    check(
      'events_free_max_range',
      sql`${t.freeMax} is null or ${t.freeMax} between 0 and 100000`,
    ),
    check(
      'events_reveal_range',
      sql`${t.revealHours} is null or ${t.revealHours} between 0 and 720`,
    ),
    check('events_doors_before_start', sql`${t.doorsAt} <= ${t.startsAt}`),
    check(
      'events_published_has_cover',
      sql`${t.status} not in ('submitted', 'published') or ${t.coverFile} is not null`,
    ),
  ],
);

/** Nom et commune du lieu, du catalogue ou saisi par l'organisateur (jointure gauche sur `venues`). */
export const placeName = sql<string>`coalesce(${venues.name}, ${events.placeName})`;
export const placeCommune = sql<string>`coalesce(${venues.commune}, ${events.placeCommune})`;

export const ticketTypes = pgTable(
  'ticket_types',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    /** 0 = la plus proche de la scène. */
    position: integer().notNull(),
    name: text().notNull(),
    /** Franc CFA : pas de centimes, donc un entier. */
    priceXof: integer('price_xof').notNull(),
    /** Couleur sur le plan. */
    color: text().notNull(),
    /** Calculée d'après les zones. */
    capacity: integer().notNull(),
    /** Payable en plusieurs fois, sans ou avec place gardée ; vide : en une fois seulement. */
    instalments: text().$type<Mode>(),
  },
  (t) => [
    uniqueIndex('ticket_types_event_position_idx').on(t.eventId, t.position),
    check('ticket_types_price_positive', sql`${t.priceXof} >= 0`),
    check('ticket_types_capacity_positive', sql`${t.capacity} > 0`),
  ],
);

export const orderStatus = pgEnum('order_status', [
  'pending',
  'paid',
  'expired',
  'cancelled',
  /** Lot de billets papier imprimés : ils ouvrent la porte, mais n'entrent dans aucun chiffre de vente en ligne. */
  'paper',
  /** Paiement en plusieurs fois commencé : pas encore de billet. */
  'plan',
  /** Billet acheté en revente : la place reste comptée dans la première vente. */
  'resale',
]);
export const paymentStatus = pgEnum('payment_status', [
  'pending',
  'succeeded',
  'failed',
  /** Argent reçu mais aucune place à donner : à rembourser à la main. */
  'refund_due',
  'refunded',
]);

export const orders = pgTable(
  'orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Secret remis à l'acheteur : il donne accès à la commande et aux billets. */
    token: text().notNull(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    status: orderStatus().notNull().default('pending'),
    phone: text(),
    /** Toujours en minuscules. Reçoit les billets et le code pour les retrouver. */
    email: text(),
    /** Billets envoyés par e-mail. */
    mailedAt: timestamp('mailed_at', { withTimezone: true }),
    /** Type de billets annoncé dans le dernier e-mail (vrai : renforcés) ; vide, aucun e-mail n'est parti. */
    securedTold: boolean('secured_told'),
    /** Clé publique du téléphone qui porte les billets renforcés ; le secret ne quitte jamais ce téléphone. */
    deviceKey: text('device_key'),
    /** Acheteur et amis prévenus par e-mail que l'événement est annulé. */
    cancelToldAt: timestamp('cancel_told_at', { withTimezone: true }),
    feeXof: integer('fee_xof').notNull(),
    /** Taux de commission figé à la création, en points de base ; les anciennes commandes comptent 0. */
    commissionBp: integer('commission_bp').notNull().default(0),
    /** Part de 8Tickets sur le prix des billets, en francs entiers : figée avec le taux. */
    commissionXof: integer('commission_xof').notNull().default(0),
    /** Assurance choisie par l'acheteur, comprise dans le total : ni pour l'organisateur, ni des frais de commande. */
    insuranceXof: integer('insurance_xof').notNull().default(0),
    totalXof: integer('total_xof').notNull(),
    /** Code promo appliqué ; les prix des places sont déjà réduits. */
    promoId: uuid('promo_id').references((): AnyPgColumn => promos.id),
    /** Lien de suivi par lequel l'acheteur est arrivé. */
    sourceId: uuid('source_id').references((): AnyPgColumn => trackLinks.id),
    /** Achat d'un billet en revente : il n'a pas de place à lui, la place est celle de la revente. */
    resaleId: uuid('resale_id').references((): AnyPgColumn => resales.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    /** L'avis sur l'événement a été demandé : une seule fois par commande. */
    reviewAskedAt: timestamp('review_asked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('orders_token_idx').on(t.token),
    index('orders_event_idx').on(t.eventId),
    index('orders_email_idx').on(t.email),
    index('orders_phone_idx').on(t.phone),
    // Un seul acheteur à la fois pour un billet en revente.
    uniqueIndex('orders_one_resale_idx')
      .on(t.resaleId)
      .where(sql`${t.status} = 'pending'`),
    index('orders_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'pending'`),
  ],
);

/** Billets recherchés : un code envoyé à chaque adresse trouvée, sous la même demande. */
export const retrievals = pgTable(
  'retrievals',
  {
    id: uuid().primaryKey().defaultRandom(),
    request: uuid().notNull(),
    email: text().notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('retrievals_request_idx').on(t.request),
    index('retrievals_email_idx').on(t.email),
  ],
);

/** Réglages généraux du super admin. Sans ligne, la valeur par défaut du code s'applique. */
export const settings = pgTable('settings', {
  key: text().primaryKey(),
  enabled: boolean().notNull(),
  /** Pour les réglages qui sont un nombre (le taux de commission) ; vide pour un simple interrupteur. */
  value: integer(),
  /** Pour les réglages qui en réunissent plusieurs (le paiement en plusieurs fois). */
  data: jsonb(),
});

export const orderSeats = pgTable(
  'order_seats',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    /** Bloc, rang et siège : « C2-14 ». */
    seat: text().notNull(),
    /** Nom et prix figés au moment de l'achat. */
    category: text().notNull(),
    priceXof: integer('price_xof').notNull(),
    /** Remise déjà retirée de `priceXof`. */
    discountXof: integer('discount_xof').notNull().default(0),
    /** Contenu du QR code. */
    code: text().notNull(),
    /** Vrai tant que la place est retenue ou vendue. */
    active: boolean().notNull().default(true),
    /** Billet envoyé à quelqu'un d'autre : son porteur actuel. Vide : l'acheteur. */
    passId: uuid('pass_id').references((): AnyPgColumn => passes.id),
    /** Dernier changement de porteur ou de téléphone, à transmettre aux portes. */
    holderAt: timestamp('holder_at', { withTimezone: true }),
    /** Remboursé par l'assurance : le billet est à elle et n'ouvre plus rien, jusqu'à ce qu'il soit revendu. */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
  },
  (t) => [
    // La garantie centrale : une place n'a jamais deux acheteurs.
    uniqueIndex('order_seats_one_buyer_idx')
      .on(t.eventId, t.seat)
      .where(sql`${t.active}`),
    uniqueIndex('order_seats_code_idx').on(t.code),
    index('order_seats_order_idx').on(t.orderId),
  ],
);

/** Un billet envoyé à quelqu'un : son lien secret à lui. L'envoyeur ne l'a plus. */
export const passes = pgTable(
  'passes',
  {
    id: uuid().primaryKey().defaultRandom(),
    token: text().notNull(),
    seatId: uuid('seat_id')
      .notNull()
      .references(() => orderSeats.id, { onDelete: 'cascade' }),
    /** Qui l'a envoyé : un autre porteur, ou l'acheteur si vide. */
    fromPassId: uuid('from_pass_id').references((): AnyPgColumn => passes.id),
    email: text().notNull(),
    /** Billet acheté en revente : le vendeur ne peut plus le reprendre. */
    resaleId: uuid('resale_id').references((): AnyPgColumn => resales.id),
    deviceKey: text('device_key'),
    /** Repris par l'envoyeur avant d'avoir été ouvert. */
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('passes_token_idx').on(t.token),
    index('passes_seat_idx').on(t.seatId),
    index('passes_email_idx').on(t.email),
  ],
);

/** Un billet remis en vente par son acheteur. Les sommes sont figées le jour de la demande. */
export const resales = pgTable(
  'resales',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    seatId: uuid('seat_id')
      .notNull()
      .references(() => orderSeats.id, { onDelete: 'cascade' }),
    /** Commande du vendeur : c'est lui qu'on paie et qu'on prévient. */
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** Remis en vente par l'assurance qui l'a remboursé : `backXof` lui revient. */
    claimId: uuid('claim_id').references((): AnyPgColumn => claims.id),
    status: text().$type<ResaleStatus>().notNull(),
    /** Prix payé la première fois. */
    priceXof: integer('price_xof').notNull(),
    /** Frais de revente ajoutés pour le nouvel acheteur. */
    markupXof: integer('markup_xof').notNull(),
    /** Frais de l'opérateur, retirés de ce que reçoit le vendeur. */
    feeXof: integer('fee_xof').notNull(),
    backXof: integer('back_xof').notNull(),
    /** Part des frais de revente donnée à l'organisateur. */
    organizerXof: integer('organizer_xof').notNull().default(0),
    /** Pourquoi elle a été refusée ou s'est arrêtée : dit au vendeur, tel quel. */
    reason: text(),
    decidedBy: uuid('decided_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Dernier changement d'état. */
    changedAt: timestamp('changed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    soldAt: timestamp('sold_at', { withTimezone: true }),
    /** Le vendeur a reçu son argent. */
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    refundReference: text('refund_reference'),
    /** Ce que le vendeur sait déjà : un état, ou « refunded ». */
    toldAs: text('told_as'),
    createdAt: createdAt(),
  },
  (t) => [
    index('resales_event_idx').on(t.eventId, t.status),
    index('resales_order_idx').on(t.orderId),
    uniqueIndex('resales_one_per_seat_idx')
      .on(t.seatId)
      .where(sql`${t.status} in ('requested', 'listed')`),
  ],
);

/** Téléphones à prévenir pour une commande, ou pour un billet reçu d'un ami. */
export const pushDevices = pgTable(
  'push_devices',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    passId: uuid('pass_id').references(() => passes.id, {
      onDelete: 'cascade',
    }),
    /** Adresse du téléphone chez Firebase. */
    token: text().notNull(),
    platform: text().notNull(),
    /** Ce que ce téléphone sait déjà : une différence le fait prévenir. */
    knownStart: timestamp('known_start', { withTimezone: true }).notNull(),
    knownPlace: text('known_place').notNull(),
    /** L'acheteur a vu ses billets, ou en a été prévenu. */
    readyAt: timestamp('ready_at', { withTimezone: true }),
    /** Prévenu que son QR code est apparu. */
    revealedAt: timestamp('revealed_at', { withTimezone: true }),
    /** Prévenu que l'événement est annulé. */
    cancelToldAt: timestamp('cancel_told_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('push_devices_unique')
      .on(t.orderId, t.passId, t.token)
      .nullsNotDistinct(),
    index('push_devices_token_idx').on(t.token),
  ],
);

/** Téléphones qui ont activé « Recevoir les nouveautés » dans l'app, avec ou sans achat. */
export const newsDevices = pgTable('news_devices', {
  /** Adresse du téléphone chez Firebase. */
  token: text().primaryKey(),
  platform: text().notNull(),
  createdAt: createdAt(),
});

/** Premières ouvertures de l'app, par jour et par type de téléphone. Un compte, aucun identifiant. */
export const appInstalls = pgTable(
  'app_installs',
  {
    day: date().notNull(),
    platform: text().notNull(),
    count: integer().notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.day, t.platform] })],
);

/** Versions de l'app annoncées par le super admin, une par type de téléphone. */
export const appReleases = pgTable(
  'app_releases',
  {
    id: uuid().primaryKey().defaultRandom(),
    platform: text().$type<'ios' | 'android'>().notNull(),
    /** « 1.0.1 », comme dans le magasin. */
    version: text().notNull(),
    /** `major` : l'app demande la mise à jour avant de continuer. */
    level: text().$type<'minor' | 'medium' | 'major'>().notNull(),
    notes: text().notNull(),
    /** Pour les téléphones en anglais ; vide, le français s'affiche. */
    notesEn: text('notes_en'),
    /** Faux : plus aucun téléphone n'en entend parler. */
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('app_releases_version_idx').on(t.platform, t.version),
    check('app_releases_platform', sql`${t.platform} in ('ios', 'android')`),
    check(
      'app_releases_level',
      sql`${t.level} in ('minor', 'medium', 'major')`,
    ),
  ],
);

/** À qui part un message : tous, les acheteurs d'un événement, ou une liste choisie. */
export type Audience =
  | { to: 'all' }
  | { to: 'event'; event: string }
  /** Numéros ou e-mails d'acheteurs (push), identifiants d'organisateurs (e-mail). */
  | { to: 'some'; people: string[] };

/** Messages écrits par le super admin : notifications aux acheteurs, e-mails aux organisateurs. */
export const messages = pgTable(
  'messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    channel: text().$type<'push' | 'mail'>().notNull(),
    /** `info` : porteurs de billets ; `news` : seulement les téléphones qui l'ont demandé. */
    kind: text().$type<'info' | 'news'>().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    /** Événement ouvert quand on touche la notification. */
    openEventId: uuid('open_event_id').references(() => events.id, {
      onDelete: 'set null',
    }),
    audience: jsonb().$type<Audience>().notNull(),
    /** Écrit par le site lui-même, pour annoncer de nouveaux événements. */
    auto: boolean().notNull().default(false),
    sendAt: timestamp('send_at', { withTimezone: true }).notNull(),
    status: text()
      .$type<'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled'>()
      .notNull()
      .default('scheduled'),
    sent: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    /** Pourquoi rien n'est parti, prêt à afficher. */
    error: text(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [
    index('messages_due_idx').on(t.status, t.sendAt),
    check('messages_channel', sql`${t.channel} in ('push', 'mail')`),
    check('messages_kind', sql`${t.kind} in ('info', 'news')`),
  ],
);

/** Destinataires d'un message en cours d'envoi. Effacés à la fin : seuls les totaux restent. */
export const messageTargets = pgTable(
  'message_targets',
  {
    messageId: uuid('message_id')
      .notNull()
      .references(() => messages.id, { onDelete: 'cascade' }),
    /** Adresse Firebase ou e-mail. */
    target: text().notNull(),
    name: text(),
    status: text()
      .$type<'waiting' | 'sending' | 'ok' | 'failed'>()
      .notNull()
      .default('waiting'),
    attempts: integer().notNull().default(0),
    /** En attente : pas avant. En cours : pris à cette heure. */
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.target] }),
    index('message_targets_status_idx').on(t.messageId, t.status, t.at),
  ],
);

/** Structure qui scanne avec sa propre app, par l'API. Créée par le super admin. */
export const partners = pgTable(
  'partners',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    contact: text().notNull(),
    email: text().notNull(),
    /** Vrai : tous les événements en ligne ; sinon ceux de `partner_events`. */
    allEvents: boolean('all_events').notNull().default(false),
    /** Empreinte de la clé : elle suffit pour la reconnaître. */
    keyHash: text('key_hash').notNull(),
    /** La clé chiffrée (AES-256-GCM) avec un secret gardé hors de la base. */
    keySealed: text('key_sealed').notNull(),
    keyHint: text('key_hint').notNull(),
    keyAt: timestamp('key_at', { withTimezone: true }).notNull(),
    /** Lien envoyé par e-mail pour lire la clé, valable 48 h. */
    linkHash: text('link_hash'),
    linkExpiresAt: timestamp('link_expires_at', { withTimezone: true }),
    linkOpenedAt: timestamp('link_opened_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('partners_key_idx').on(t.keyHash),
    uniqueIndex('partners_link_idx').on(t.linkHash),
  ],
);

export const partnerEvents = pgTable(
  'partner_events',
  {
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.partnerId, t.eventId] })],
);

/** Accès d'un agent à l'entrée : un lien secret par personne ou par porte, sans compte. */
export const gates = pgTable(
  'gates',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    token: text().notNull(),
    /** Code personnel de l'agent, demandé à la première ouverture. Vide : ancien accès. */
    pin: text(),
    pinAttempts: integer('pin_attempts').notNull().default(0),
    /** Empreinte du secret remis au seul téléphone autorisé. */
    deviceHash: text('device_hash'),
    /** Responsable : peut annuler une entrée et tenir le guichet. */
    lead: boolean().notNull().default(false),
    /** Porte d'un partenaire : elle ne s'ouvre que par l'API, jamais par le lien. */
    partnerId: uuid('partner_id').references(() => partners.id),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('gates_token_idx').on(t.token),
    index('gates_event_idx').on(t.eventId),
    uniqueIndex('gates_partner_idx').on(t.partnerId, t.eventId),
  ],
);

/** Chaque scan d'un partenaire et la réponse donnée. Le QR code lui-même n'est jamais gardé. */
export const partnerScans = pgTable(
  'partner_scans',
  {
    id: uuid().primaryKey().defaultRandom(),
    partnerId: uuid('partner_id')
      .notNull()
      .references(() => partners.id, { onDelete: 'cascade' }),
    /** Vide : aucun contrôle n'était ouvert. */
    eventId: uuid('event_id').references(() => events.id, {
      onDelete: 'set null',
    }),
    /** Numéro choisi par le partenaire. */
    ref: text(),
    accepted: boolean().notNull(),
    reason: text().notNull(),
    message: text().notNull(),
    seat: text(),
    category: text(),
    /** Ce que le partenaire veut garder avec son scan. */
    data: jsonb(),
    createdAt: createdAt(),
  },
  (t) => [
    index('partner_scans_partner_idx').on(t.partnerId, t.createdAt),
    index('partner_scans_ref_idx').on(t.partnerId, t.ref),
  ],
);

/** Billets scannés à l'entrée, y compris les refus pour billet déjà utilisé. */
export const checkins = pgTable(
  'checkins',
  {
    /** Choisi par le téléphone de l'agent. */
    id: uuid().primaryKey(),
    seatId: uuid('seat_id')
      .notNull()
      .references(() => orderSeats.id),
    gateId: uuid('gate_id')
      .notNull()
      .references(() => gates.id),
    accepted: boolean().notNull(),
    /** Heure du téléphone ; `createdAt` est l'heure de réception. */
    scannedAt: timestamp('scanned_at', { withTimezone: true }).notNull(),
    /** Entré au guichet, sans QR code. */
    desk: boolean().notNull().default(false),
    /** Entrée annulée par un responsable : le billet peut resservir. */
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => gates.id),
    createdAt: createdAt(),
  },
  (t) => [
    // Un billet n'ouvre qu'une fois.
    uniqueIndex('checkins_one_entry_idx')
      .on(t.seatId)
      .where(sql`${t.accepted}`),
    index('checkins_gate_idx').on(t.gateId),
  ],
);

/** QR codes refusés pour une autre raison que « déjà utilisé » : trop d'un coup, et la porte est signalée. */
export const refusals = pgTable(
  'refusals',
  {
    /** Choisi par le téléphone de l'agent. */
    id: uuid().primaryKey(),
    gateId: uuid('gate_id')
      .notNull()
      .references(() => gates.id, { onDelete: 'cascade' }),
    reason: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('refusals_gate_idx').on(t.gateId, t.createdAt)],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    provider: text().notNull(),
    method: text().notNull(),
    /** Référence envoyée au prestataire. */
    ref: text().notNull(),
    /** Référence donnée par le prestataire, une fois la transaction vérifiée. */
    providerReference: text('provider_reference'),
    /** Reçue par notification mais pas encore vérifiée chez le prestataire. */
    unverifiedReference: text('unverified_reference'),
    amountXof: integer('amount_xof').notNull(),
    /** Un versement d'un paiement en plusieurs fois. */
    instalment: boolean().notNull().default(false),
    /** Somme à rendre si ce n'est pas tout le paiement ; 0 : rien à rendre. */
    refundXof: integer('refund_xof'),
    status: paymentStatus().notNull().default('pending'),
    createdAt: createdAt(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    /** Numéro du transfert rendu au client. */
    refundReference: text('refund_reference'),
  },
  (t) => [
    uniqueIndex('payments_provider_reference_idx').on(
      t.provider,
      t.providerReference,
    ),
    index('payments_ref_idx').on(t.ref),
    index('payments_order_idx').on(t.orderId),
  ],
);

/** Paiement en plusieurs fois d'une commande. Les règles sont celles que le client a acceptées. */
export const instalmentPlans = pgTable(
  'instalment_plans',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** `free` : aucune place gardée. `reserved` : places gardées jusqu'à la date limite. */
    mode: text().$type<Mode>().notNull(),
    rules: jsonb().$type<Rules>().notNull(),
    deadline: timestamp({ withTimezone: true }).notNull(),
    /** Premier versement reçu ; vide, le client n'a encore rien payé. */
    startedAt: timestamp('started_at', { withTimezone: true }),
    paidXof: integer('paid_xof').notNull().default(0),
    /** Mode sans réservation : places retenues le temps du dernier versement. */
    holdUntil: timestamp('hold_until', { withTimezone: true }),
    /** Événement reporté : le client n'a pas encore choisi entre garder et être remboursé. */
    postponedAt: timestamp('postponed_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Pourquoi il s'est arrêté ; vide s'il est allé au bout. */
    closedAs: text('closed_as').$type<Cause>(),
    /** À rendre au client une fois arrêté. */
    refundXof: integer('refund_xof').notNull().default(0),
    /** Frais du prestataire de paiement, à la charge de l'organisateur. */
    organizerFeeXof: integer('organizer_fee_xof').notNull().default(0),
    // ---------- Ce que le client sait déjà ----------
    toldPaidXof: integer('told_paid_xof').notNull().default(0),
    /** Dernier palier de places restantes annoncé, en pourcentage. */
    toldLevel: integer('told_level').notNull().default(100),
    stockToldAt: timestamp('stock_told_at', { withTimezone: true }),
    /** Dernier rappel envoyé : nombre de jours avant la date limite. */
    toldDays: integer('told_days'),
    postponeToldAt: timestamp('postpone_told_at', { withTimezone: true }),
    closeToldAt: timestamp('close_told_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('instalment_plans_open_idx')
      .on(t.deadline)
      .where(sql`${t.closedAt} is null and ${t.startedAt} is not null`),
    check('instalment_plans_paid_positive', sql`${t.paidXof} >= 0`),
  ],
);

/** Choix du super admin. Sans ligne, le réglage par défaut du code s'applique. */
export const paymentProviders = pgTable('payment_providers', {
  code: text().primaryKey(),
  enabled: boolean().notNull(),
});

/** Prestataire imposé pour un moyen de paiement ; désactivé si `enabled` est faux. */
export const paymentMethods = pgTable('payment_methods', {
  method: text().primaryKey(),
  enabled: boolean().notNull(),
  provider: text(),
  /** Le nom de l'opérateur s'affiche à côté de son logo. Le même choix pour tous les moyens. */
  showLabel: boolean('show_label').notNull().default(true),
  /** Nom et logo choisis par le super admin ; null = ceux d'origine. */
  label: text(),
  logoFile: text('logo_file'),
  /** Place dans la liste du client ; null = ordre d'origine, à la suite. */
  position: integer(),
});

/** Moyen coupé chez un prestataire précis. Sans ligne, le moyen est actif chez lui. */
export const providerMethods = pgTable(
  'provider_methods',
  {
    provider: text().notNull(),
    method: text().notNull(),
    enabled: boolean().notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.method] })],
);

/** Argent versé aux organisateurs. Une erreur s'annule, elle ne s'efface pas. */
export const payouts = pgTable(
  'payouts',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Numéro du reçu. */
    number: serial().notNull(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    amountXof: integer('amount_xof').notNull(),
    /** Orange Money, virement, espèces… */
    method: text().notNull(),
    /** Numéro de la transaction ou du virement. */
    reference: text(),
    note: text(),
    /** Jour du versement. */
    paidOn: date('paid_on').notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    createdAt: createdAt(),
  },
  (t) => [
    index('payouts_org_idx').on(t.organizationId),
    index('payouts_event_idx').on(t.eventId),
    check('payouts_positive', sql`${t.amountXof} > 0`),
  ],
);

/** Une valeur changée, prête à lire. */
export interface Change {
  what: string;
  before: string | null;
  after: string | null;
}

/** Qui a fait quoi. Rien n'y est modifié ni effacé, et aucun secret n'y entre. */
export const audit = pgTable(
  'audit',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Vide si le compte n'existe plus : le nom et l'adresse restent. */
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    name: text().notNull(),
    email: text().notNull(),
    /** Fait par l'équipe 8Tickets. */
    staff: boolean().notNull(),
    /** Structure concernée ; vide pour un réglage général. */
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    eventId: uuid('event_id').references(() => events.id, {
      onDelete: 'set null',
    }),
    /** Rubrique, pour filtrer. */
    topic: text().notNull(),
    /** « Prix et places modifiés ». */
    action: text().notNull(),
    changes: jsonb().$type<Change[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_date_idx').on(t.createdAt),
    index('audit_org_idx').on(t.organizationId, t.createdAt),
    index('audit_event_idx').on(t.eventId),
  ],
);

/** Avis donnés après l'événement : un par acheteur, et un par billet reçu d'un ami. */
export const reviews = pgTable(
  'reviews',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    /** Vide : l'avis de l'acheteur. */
    passId: uuid('pass_id').references(() => passes.id, {
      onDelete: 'cascade',
    }),
    /** De 1 à 5 étoiles. */
    rating: integer().notNull(),
    comment: text(),
    /** Masqué par le super admin : l'organisateur ne le voit plus, et il ne compte plus. */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('reviews_one_each').on(t.orderId, t.passId).nullsNotDistinct(),
    index('reviews_event_idx').on(t.eventId, t.createdAt),
    check('reviews_rating', sql`${t.rating} between 1 and 5`),
  ],
);

// ---------- Pour vendre plus ----------
/** Codes promo d'un événement. La remise est à la charge de l'organisateur : elle baisse le prix des places. */
export const promos = pgTable(
  'promos',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    /** Toujours en majuscules. */
    code: text().notNull(),
    /** Un seul des trois : un pourcentage, un montant retiré à chaque place, ou une place offerte pour une achetée. */
    percent: integer(),
    amountXof: integer('amount_xof'),
    oneFree: boolean('one_free').notNull().default(false),
    /** Noms des catégories concernées ; vide, toutes. */
    categories: jsonb().$type<string[]>(),
    /** Places au total à ce tarif ; vide, sans limite. */
    maxSeats: integer('max_seats'),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('promos_code_idx').on(t.eventId, t.code),
    check(
      'promos_one_kind',
      sql`(${t.percent} is not null)::int + (${t.amountXof} is not null)::int + ${t.oneFree}::int = 1`,
    ),
    check(
      'promos_percent_range',
      sql`${t.percent} is null or ${t.percent} between 1 and 100`,
    ),
    check(
      'promos_amount_positive',
      sql`${t.amountXof} is null or ${t.amountXof} > 0`,
    ),
  ],
);

/** Liens de suivi : d'où viennent les ventes (Facebook, WhatsApp, un influenceur…). */
export const trackLinks = pgTable(
  'track_links',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** Fin de l'adresse partagée : « ?de=… ». */
    code: text().notNull(),
    clicks: integer().notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('track_links_code_idx').on(t.code),
    index('track_links_event_idx').on(t.eventId),
  ],
);

/** « Prévenez-moi » : événement complet, ou vente pas encore ouverte. Un seul message par inscription. */
export const waitlist = pgTable(
  'waitlist',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    email: text(),
    /** Adresse du téléphone chez Firebase, depuis l'app. */
    pushToken: text('push_token'),
    toldAt: timestamp('told_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('waitlist_email_idx').on(t.eventId, t.email),
    uniqueIndex('waitlist_push_idx').on(t.eventId, t.pushToken),
    check(
      'waitlist_someone',
      sql`${t.email} is not null or ${t.pushToken} is not null`,
    ),
  ],
);

/** Invitations gratuites : une commande payée à 0 F par invité. */
export const guestPasses = pgTable(
  'guest_passes',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    name: text().notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('guest_passes_event_idx').on(t.eventId),
    uniqueIndex('guest_passes_order_idx').on(t.orderId),
  ],
);

/** Lots de billets papier avec QR code, pris sur les places gardées (`events.paper`). */
export const paperBatches = pgTable(
  'paper_batches',
  {
    id: uuid().primaryKey().defaultRandom(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id),
    /** Commande au statut « paper » qui porte les places du lot. */
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    /** Point de vente ou vendeur. */
    label: text().notNull(),
    category: text().notNull(),
    priceXof: integer('price_xof').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('paper_batches_event_idx').on(t.eventId),
    uniqueIndex('paper_batches_order_idx').on(t.orderId),
  ],
);
/** Un billet d'un lot : son numéro imprimé, et s'il est vendu. Annulé, sa place n'est plus `active`. */
export const paperTickets = pgTable(
  'paper_tickets',
  {
    batchId: uuid('batch_id')
      .notNull()
      .references(() => paperBatches.id, { onDelete: 'cascade' }),
    number: integer().notNull(),
    seatId: uuid('seat_id')
      .notNull()
      .references(() => orderSeats.id, { onDelete: 'cascade' }),
    soldAt: timestamp('sold_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.batchId, t.number] }),
    uniqueIndex('paper_tickets_seat_idx').on(t.seatId),
  ],
);

// ---------- Assurance des billets ----------
/** Compagnies d'assurance. L'accord (`…Bp`) est au super admin, l'offre à la compagnie. */
export const insurers = pgTable(
  'insurers',
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Montré au client au moment de payer. */
    name: text().notNull(),
    email: text().notNull(),
    /** Part de 8Tickets sur ce que le client paie pour s'assurer, en points de base. */
    commissionBp: integer('commission_bp').notNull(),
    /** Taux le plus haut que la compagnie peut demander. */
    maxBp: integer('max_bp').notNull(),
    /** Parts de 8Tickets et de l'organisateur quand un billet remboursé est revendu. */
    resaleBp: integer('resale_bp').notNull(),
    organizerBp: integer('organizer_bp').notNull(),
    /** Ce que paie le client, sur le prix du billet. */
    rateBp: integer('rate_bp').notNull().default(0),
    minPriceXof: integer('min_price_xof').notNull().default(0),
    cases: jsonb().$type<Cover[]>().notNull(),
    /** Dernier moment pour demander, en heures avant l'événement. */
    closeHours: integer('close_hours').notNull().default(24),
    /** Première offre enregistrée ; vide, rien n'est encore proposé aux clients. */
    offerAt: timestamp('offer_at', { withTimezone: true }),
    /** Arrêtée par le super admin : plus de vente, mais elle répond toujours aux demandes. */
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      'insurers_rates',
      sql`${t.commissionBp} between 0 and 10000 and ${t.maxBp} between 0 and 10000
        and ${t.rateBp} between 0 and ${t.maxBp} and ${t.resaleBp} >= 0
        and ${t.organizerBp} >= 0 and ${t.resaleBp} + ${t.organizerBp} <= 10000`,
    ),
  ],
);

/** Événements choisis par la compagnie. Aucun : elle les couvre tous. */
export const insurerEvents = pgTable(
  'insurer_events',
  {
    insurerId: uuid('insurer_id')
      .notNull()
      .references(() => insurers.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.insurerId, t.eventId] })],
);

/** Une place assurée. Les conditions sont celles que le client a acceptées ; elles valent une fois la commande payée. */
export const policies = pgTable(
  'policies',
  {
    id: uuid().primaryKey().defaultRandom(),
    insurerId: uuid('insurer_id')
      .notNull()
      .references(() => insurers.id),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    seatId: uuid('seat_id')
      .notNull()
      .references(() => orderSeats.id, { onDelete: 'cascade' }),
    /** Prix du billet, rendu en entier si le cas est couvert. */
    priceXof: integer('price_xof').notNull(),
    premiumXof: integer('premium_xof').notNull(),
    /** Part de 8Tickets dans `premiumXof`. */
    commissionXof: integer('commission_xof').notNull(),
    cases: jsonb().$type<Cover[]>().notNull(),
    closeHours: integer('close_hours').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('policies_seat_idx').on(t.seatId),
    index('policies_order_idx').on(t.orderId),
    index('policies_insurer_idx').on(t.insurerId, t.createdAt),
  ],
);

/** Demandes de remboursement d'un billet assuré. */
export const claims = pgTable(
  'claims',
  {
    id: uuid().primaryKey().defaultRandom(),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => policies.id),
    status: text().$type<ClaimStatus>().notNull().default('sent'),
    /** Le cas, tel qu'il était écrit dans les conditions. */
    cause: text().notNull(),
    /** Nom du client, à comparer avec le justificatif. */
    name: text().notNull(),
    note: text(),
    /** Justificatif chiffré, sur le disque ; vide une fois effacé. */
    file: text(),
    fileType: text('file_type').notNull(),
    /** La compagnie doit répondre avant. */
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    /** Pourquoi elle est refusée ou s'est arrêtée : dit au client, tel quel. */
    reason: text(),
    decidedBy: uuid('decided_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    changedAt: timestamp('changed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    refundReference: text('refund_reference'),
    /** Ce que le client sait déjà : un état, ou « refunded ». */
    toldAs: text('told_as'),
    createdAt: createdAt(),
  },
  (t) => [
    index('claims_policy_idx').on(t.policyId),
    uniqueIndex('claims_one_open_idx')
      .on(t.policyId)
      .where(sql`${t.status} in ('sent', 'accepted')`),
  ],
);

/** Argent échangé avec une compagnie : `payout` vers elle, `deposit` reçu d'elle. */
export const insurerMoves = pgTable(
  'insurer_moves',
  {
    id: uuid().primaryKey().defaultRandom(),
    insurerId: uuid('insurer_id')
      .notNull()
      .references(() => insurers.id),
    kind: text().$type<'payout' | 'deposit'>().notNull(),
    amountXof: integer('amount_xof').notNull(),
    method: text().notNull(),
    reference: text(),
    paidOn: date('paid_on').notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('insurer_moves_idx').on(t.insurerId),
    check('insurer_moves_positive', sql`${t.amountXof} > 0`),
  ],
);
