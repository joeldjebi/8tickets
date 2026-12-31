import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

const API = `${process.env.API_URL ?? 'http://127.0.0.1:4100'}/api`;

/** De la scène vers le fond. Un bloc est assis (`rows`) ou debout (`capacity`). */
export interface Plan {
  /** Places non numérotées : une zone par catégorie, sans plan de salle. */
  placement?: 'libre';
  /** Ouverture des gradins autour de la scène, en degrés. */
  span?: number;
  /** Rangs droits, parallèles à la scène ; en arc sinon. */
  rangs?: 'droits';
  /** Scène ronde ; ronde sous une voile devant la lagune (Anoumabo) ; large sous une voûte (Parc des expositions) ; terrain au centre, public tout autour (Palais des sports) ; la même avec la scène à un bout ; rideau doré sous une coupole ajourée (Palais des congrès). */
  scene?: 'ronde' | 'lagune' | 'halle' | 'arene' | 'concert' | 'dome';
  portes?: Porte[];
  rings: {
    start?: number;
    /** « arene » et « concert » : côté du terrain, « face » sinon. « sol » : sur le terrain, en concert seulement. */
    cote?: 'face' | 'fond' | 'gauche' | 'droite' | 'sol';
    /** Public tout autour : tribune droite ; gradin en arc sinon. */
    rangs?: 'droits';
    /** Public tout autour : ouverture d'un gradin en arc, 120 degrés sinon. */
    span?: number;
    /**
     * `sans` : sièges retirés, « rang-siège » ; les autres gardent leur numéro. `suite` : les
     * numéros continuent d'un rang à l'autre. `inverse` : le numéro 1 est de l'autre côté.
     * `dec` : décalage de chaque rang, en sièges.
     */
    blocks: { id: string; rows?: number[]; sans?: string[]; suite?: true; inverse?: true; dec?: number[]; capacity?: number; pos?: Pos }[];
  }[];
}
/** Bloc placé à la main : milieu du premier rang, direction du dossier en degrés, rayon s'il est en arc, largeur d'une zone debout, hauteur autour d'un terrain. */
export interface Pos {
  x: number;
  z: number;
  o: number;
  r?: number;
  l?: number;
  h?: number;
  /** Écart entre deux sièges, puis entre deux rangs. */
  e?: number;
  p?: number;
}
/** Porte de la salle ; `nom` dit à qui elle sert, `o` la direction du mur en degrés. */
export interface Porte {
  type: 'entree' | 'sortie' | 'mixte';
  nom?: string;
  x: number;
  z: number;
  o?: number;
}
/** Porte réglée pour un événement : sans position si les places ne sont pas numérotées ; `pour`, les catégories qui y passent. */
export interface PorteEvenement extends Omit<Porte, 'x' | 'z'> {
  x?: number;
  z?: number;
  pour?: number[];
}
/** Places gardées pour des billets papier : par bloc, des suites « du … au … » comptées depuis le premier rang. */
export type Papier = Record<string, [number, number][]>;
/** Pour chaque bloc, la catégorie de chaque rang ; -1 si le rang n'est pas en vente. */
export type Zones = Record<string, number[]>;
export interface Venue {
  id: string;
  name: string;
  commune: string;
  plan: Plan;
  confirmed: boolean;
  /** Le même pour toutes les fiches d'un bâtiment. */
  building: string;
  /** Retirée des listes. */
  hidden: boolean;
  /** Photo de repère, visible du super admin seulement. */
  photo: string | null;
  seated: number;
  standing: number;
  /** Côté administration seulement. */
  events?: number;
}
export interface VenueRequest {
  id: string;
  name: string;
  commune: string;
  note: string | null;
  organization: string;
  createdAt: string;
}
export interface PublicEvent {
  slug: string;
  title: string;
  category: string;
  description: string;
  venueName: string;
  commune: string;
  organization: string;
  startsAt: string;
  doorsAt: string;
  coverFile: string;
  coverWidth: number;
  coverHeight: number;
  plan: Plan;
  zones: Zones;
  /** Fermée, l'événement reste visible mais on ne peut plus y acheter de places. */
  salesOpen: boolean;
  /** Fermée, la vente s'ouvrira seule à cette date. */
  salesOpenAt: string | null;
  /** À la une de l'agenda de l'app ; un seul à la fois. */
  featured: boolean;
  /** Événement annulé : la raison donnée aux clients. */
  cancelled?: string | null;
  ticketTypes: { name: string; priceXof: number; color: string }[];
}
export type Status = 'draft' | 'submitted' | 'published' | 'rejected' | 'cancelled';
export type Access = 'owner' | 'assistant' | 'accountant';
export interface ManagedEvent extends Omit<PublicEvent, 'coverFile' | 'ticketTypes'> {
  id: string;
  coverFile: string | null;
  status: Status;
  rejectionReason: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  /** Annoncé aux téléphones qui veulent les nouveautés : cela n'arrive qu'une fois. */
  announcedAt: string | null;
  /** Places vendues et montant, hors frais de service. */
  sold?: number;
  revenueXof?: number;
  /** Commission de 8Tickets sur les ventes, et ce qui revient à l'organisateur. */
  commissionXof?: number;
  netXof?: number;
  /** Revente entre clients ouverte pour cet événement. */
  resale?: boolean;
  /** Taux propre à l'événement, en % ; `null` : il suit celui de l'organisateur ou le taux par défaut. */
  commissionPercent?: number | null;
  /** Taux appliqué aux prochaines ventes, en %. */
  commissionRate?: number;
  /** Taux suivi sans taux propre, en %, et s'il vient de l'organisateur. */
  commissionFollowed?: number;
  commissionByOrganizer?: boolean;
  /** Billets sans commission (invitations et papier) : plafond propre (`null` : le général), plafond appliqué, déjà utilisés. */
  freeMax: number | null;
  freeLimit?: number;
  freeUsed?: number;
  /** Réductions de l'organisateur : choix propre (`null` : le réglage général), et résultat. */
  promosAllowed: boolean | null;
  promosOn?: boolean;
  /** Côté administration : l'événement appartient-il à celui qui regarde ? */
  mine?: boolean;
  /** E-mail de l'acheteur exigé ; `null`, le réglage général s'applique. */
  emailRequired: boolean | null;
  /** Billets renforcés, et heures entre le QR code et les portes ; `null`, le réglage général s'applique. */
  secured: boolean | null;
  revealHours: number | null;
  /** Absente pour un lieu saisi à la main. */
  venueId: string | null;
  hallConfirmed: boolean;
  paper: Papier;
  /** `null` : les portes de la salle. */
  portes: PorteEvenement[] | null;
  hallUnchanged: boolean;
  /** Autres événements prévus dans le bâtiment le même jour (page d'un événement, côté administration). */
  sameDay?: { title: string; organization: string; hall: string }[];
  ticketTypes: { name: string; priceXof: number; color: string; capacity: number; sold?: number }[];
}
/** Événement d'une liste, avec ses ventes. */
export interface EventRow {
  id: string;
  slug: string;
  title: string;
  category: string;
  status: Status;
  orgId: string;
  organization: string;
  venueName: string;
  commune: string;
  startsAt: string;
  createdAt: string;
  past: boolean;
  salesOpen: boolean;
  coverFile: string | null;
  coverWidth: number;
  coverHeight: number;
  mine: boolean;
  commissionBp: number;
  room: number;
  sold: number;
  orders: number;
  revenueXof: number;
  commissionXof: number;
  netXof: number;
}
export interface EventList {
  list: EventRow[];
  counts: Record<string, number>;
  totals: { events: number; sold: number; room: number; revenueXof: number; commissionXof: number; netXof: number };
}
export interface OrganizerRow {
  id: string;
  name: string;
  createdAt: string;
  contact: string | null;
  email: string | null;
  house: boolean;
  events: number;
  online: number;
  orders: number;
  seats: number;
  revenueXof: number;
  /** Taux propre à l'organisateur (`null` : le taux par défaut), et taux appliqué. */
  ownBp: number | null;
  commissionBp: number;
  commissionXof: number;
  netXof: number;
}
export interface OrganizerList {
  list: OrganizerRow[];
  totals: { organizers: number; active: number; seats: number; revenueXof: number; commissionXof: number; netXof: number };
}
export interface OrganizerDetail extends OrganizerRow {
  /** Événements qui ont leur propre taux. */
  exceptions: { id: string; title: string; commissionBp: number }[];
  drafts: number;
  submitted: number;
  rejected: number;
  past: number;
  cancelled: number;
  entered: number;
  firstSaleAt: string | null;
  lastSaleAt: string | null;
  refundCount: number;
  refundXof: number;
  users: { id: string; name: string; email: string; role: Me['role']; access: Access; createdAt: string }[];
  halls: { id: string; name: string; commune: string; createdAt: string; done: boolean }[];
}
export interface Totals {
  orders: number;
  seats: number;
  totalXof: number;
  /** Prix des billets, sans les frais de service. */
  ticketsXof: number;
  feesXof: number;
  commissionXof: number;
  netXof: number;
}
export interface Stats {
  from: string;
  to: string;
  step: 'day' | 'month';
  totals: Totals & { buyers: number };
  /** La période d'avant, de même durée ; absente quand on regarde tout. */
  previous: (Totals & { buyers: number }) | null;
  series: { day: string; ticketsXof: number; totalXof: number; seats: number; orders: number }[];
  methods: { method: string | null; provider: string | null; orders: number; amountXof: number }[];
  categories: { name: string; seats: number; ticketsXof: number }[];
  events: { id: string; name: string; seats: number; ticketsXof: number }[];
  organizers: { id: string; name: string; seats: number; ticketsXof: number }[];
  hours: { hour: number; orders: number }[];
  /** Commandes commencées pendant la période. */
  orders: { paid: number; waiting: number; abandoned: number };
}
export interface Paged {
  page: number;
  pages: number;
  total: number;
}
export interface SaleRow {
  id: string;
  eventId: string;
  event: string;
  orgId: string;
  organization: string;
  phone: string | null;
  email: string | null;
  totalXof: number;
  ticketsXof: number;
  feeXof: number;
  commissionXof: number;
  commissionBp: number;
  netXof: number;
  paidAt: string;
  method: string | null;
  provider: string | null;
  reference: string | null;
  count: number;
  seats: string[] | null;
  categories: { name: string; count: number }[];
  entered: number;
}
export interface SaleList extends Paged {
  list: SaleRow[];
  totals: Totals;
}
export interface BuyerRow {
  id: string;
  /** Sa dernière commande : sert à retrouver ses achats sans écrire son numéro dans l'adresse. */
  lastOrder: string;
  phone: string | null;
  email: string | null;
  orders: number;
  seats: number;
  totalXof: number;
  ticketsXof: number;
  events: string[];
  firstAt: string;
  lastAt: string;
}
export interface BuyerList extends Paged {
  list: BuyerRow[];
  totals: { buyers: number; loyal: number; ticketsXof: number; orders: number; seats: number };
}
/** Un billet et la personne qui le porte. */
export interface AttendeeRow {
  id: string;
  eventId: string;
  event: string;
  organization: string;
  startsAt: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  kind: 'achat' | 'recu' | 'revente' | 'invite' | 'papier';
  category: string;
  seat: string;
  state: 'entres' | 'absents' | 'attendus';
  enteredAt: string | null;
  app: 'ios' | 'android' | null;
}
export interface AttendeeList extends Paged {
  list: AttendeeRow[];
  totals: { tickets: number; entered: number; absent: number; app: number };
}
/** Premières ouvertures de l'app. */
export interface Installs {
  from: string;
  to: string;
  step: 'day' | 'month';
  /** Depuis le début, sans filtre. */
  all: number;
  totals: { ios: number; android: number; total: number };
  previous: { ios: number; android: number; total: number } | null;
  series: { day: string; ios: number; android: number }[];
}
export interface Choices {
  events: { id: string; name: string; orgId: string; category: string }[];
  organizers: { id: string; name: string }[];
}
/** Suivi d'un événement. */
export interface EventSummary {
  event: { id: string; title: string; status: Status; startsAt: string; salesOpen: boolean; commissionBp: number | null; defaultBp: number; rateBp: number };
  orders: number;
  seats: number;
  grossXof: number;
  commissionXof: number;
  netXof: number;
  feesXof: number;
  methods: { method: string; provider: string; orders: number; amountXof: number }[];
  freeOrders: number;
  waiting: number;
  abandoned: number;
  refundCount: number;
  refundXof: number;
  refundedCount: number;
  refundedXof: number;
  toTell: number;
  notTold: number;
  entered: number;
}
export interface Me {
  name: string;
  email: string;
  role: 'organizer' | 'admin' | 'super_admin' | 'insurer';
  /** Responsable, assistant (sans l'argent) ou comptable (l'argent, sans rien modifier). */
  access: Access;
  organization: string | null;
}

export interface Order {
  token: string;
  event: string;
  status: 'pending' | 'paid' | 'expired' | 'cancelled' | 'refund';
  /** Événement annulé : la raison. */
  cancelled: string | null;
  refund: { amountXof: number; done: boolean; at: string | null } | null;
  expiresIn: number;
  feeXof: number;
  totalXof: number;
  emailRequired: boolean;
  /** Code promo appliqué, ce qu'il retire, et si l'événement en a. */
  promo?: string | null;
  discountXof?: number;
  promos?: boolean;
  /** Adresse masquée où les billets sont envoyés, une fois payés. */
  sentTo: string | null;
  /** Billets renforcés : le QR code n'existe que sur le téléphone porteur. */
  secured: boolean;
  revealAt?: string;
  seats: { id: string; category: string; priceXof: number; /** Prix avant remise. */ fullXof?: number; /** « Entrée Business et First » */ entrance?: string | null; code?: string; qr?: string; ref?: string; sent?: { to: string; canTakeBack: boolean } }[];
}
export interface Protection {
  secured: boolean;
  revealHours: number;
}
export interface PayOptions {
  feeXof: number;
  methods: { code: string; name: string; provider: string; test: boolean }[];
}
export interface SiteData {
  events: PublicEvent[];
  options: PayOptions;
  order?: Order;
}

/** Lecture publique. `null` si la ressource n'existe pas. */
export async function read<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API}${path}`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API : ${res.status}`);
  return res.json();
}

export async function publicEvents(): Promise<PublicEvent[]> {
  const res = await fetch(`${API}/events`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`API : ${res.status}`);
  return res.json();
}

/** Lecture au nom de l'utilisateur connecté. `null` si la ressource n'existe pas. */
export async function asUser<T>(path: string): Promise<T | null> {
  const session = (await cookies()).get('session');
  if (!session) redirect('/connexion');
  const res = await fetch(`${API}${path}`, { cache: 'no-store', headers: { cookie: `session=${session.value}` } });
  if (res.status === 401) redirect('/connexion');
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API : ${res.status}`);
  return res.json();
}

/** Pour le menu du site : « Mon espace » ou « Organisateur ». Un doute, et c'est non. */
export async function isSignedIn() {
  const session = (await cookies()).get('session');
  if (!session) return false;
  const res = await fetch(`${API}/auth/me`, { cache: 'no-store', headers: { cookie: `session=${session.value}` } }).catch(() => null);
  return !!res?.ok;
}

/** `avec` : rôles admis en plus du responsable. Le serveur vérifie la même chose. */
export async function requireRole(role: Me['role'], ...avec: Access[]) {
  const me = await asUser<Me>('/auth/me');
  if (!me) redirect('/connexion');
  // L'organisateur et l'assurance ont chacun leur espace ; le reste est à 8Tickets.
  const a = (r: Me['role']) => (r === 'organizer' || r === 'insurer' ? r : 'maison');
  const allowed = a(role) === a(me.role) && (me.role === 'super_admin' || (me.role !== 'admin' && me.access === 'owner') || avec.includes(me.access));
  if (!allowed) redirect(accueil(me));
  return me;
}

/** Première page de chacun ; un assistant ne voit pas le tableau de bord, qui parle d'argent. */
const accueil = (me: Me) => (me.role === 'insurer' ? '/assurance' : `${me.role === 'organizer' ? '/organisateur' : '/admin'}${me.access === 'assistant' ? '/evenements' : ''}`);

export interface PayoutOverview {
  totals: { netXof: number; paidXof: number; dueXof: number; readyXof: number };
  organizers: { id: string; name: string; netXof: number; paidXof: number; dueXof: number; readyXof: number }[];
  events: { id: string; title: string; startsAt: string; cancelled: boolean; past: boolean; orgId: string; organization: string; netXof: number; paidXof: number; dueXof: number }[];
  list: { id: string; number: string; orgId: string; organization: string; eventId: string; event: string; amountXof: number; method: string; reference: string | null; note: string | null; paidOn: string; by: string | null; cancelledAt: string | null; cancelReason: string | null }[];
}
export interface Team {
  people: { id: string; name: string; email: string; access: Access; createdAt: string | null; me: boolean }[];
  waiting: { id: string; email: string; access: Access; expiresAt: string; expired: boolean }[];
}
/** Structure qui scanne avec sa propre app ; sa clé n'est jamais dans la liste. */
export interface Partner {
  id: string;
  name: string;
  contact: string;
  email: string;
  allEvents: boolean;
  events: string[];
  hint: string;
  blockedAt: string | null;
  lastUsedAt: string | null;
  linkUntil: string | null;
  linkOpenedAt: string | null;
  entered: number;
  refused: number;
}
export interface Partners {
  list: Partner[];
  choices: { id: string; title: string; startsAt: string; organization: string }[];
}
export interface AuditList extends Paged {
  list: { id: string; name: string; email: string | null; staff: boolean; topic: string; action: string; changes: { what: string; before: string | null; after: string | null }[]; at: string; eventId: string | null; event: string | null; orgId: string | null; organization: string | null }[];
}
