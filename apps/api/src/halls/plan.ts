import { BadRequestException } from '@nestjs/common';

/**
 * Plan d'une salle, de la scène vers le fond : des rangées de blocs. Le site en
 * déduit le dessin (apps/web/src/site/hall.js) ; un test vérifie que les places
 * sont les mêmes des deux côtés.
 */
export interface Block {
  /**
   * Assis : « A » à « ZZ », suivi au besoin d'un secteur (« C Business ») quand la
   * numérotation repart à 1 dans le même bloc. Debout : un nom, comme « Fosse ».
   */
  id: string;
  /** Assis : nombre de sièges de chaque rang. */
  rows?: number[];
  /** Assis : sièges retirés, « rang-siège » ; les autres gardent leur numéro. */
  sans?: string[];
  /** Les numéros continuent d'un rang à l'autre, au lieu de repartir à 1. */
  suite?: true;
  /** Le numéro 1 est de l'autre côté du rang. */
  inverse?: true;
  /** Rang par rang, décalage par rapport au milieu du bloc, en sièges. */
  dec?: number[];
  /** Debout : nombre de personnes. */
  capacity?: number;
  /** Position dessinée à la main ; tous les blocs d'un plan en ont une, ou aucun. */
  pos?: Pos;
}
export interface Pos {
  /** Milieu du premier rang, la scène ou le terrain étant à l'origine. */
  x: number;
  z: number;
  /** Direction du dossier, en degrés : 0 = vers le fond de la salle. */
  o: number;
  /** Rayon du premier rang en arc ; rangs droits sinon. */
  r?: number;
  /** Zone debout : largeur. */
  l?: number;
  /** Autour d'un terrain : hauteur du premier rang. */
  h?: number;
  /** Écart entre deux sièges, 17 sinon. */
  e?: number;
  /** Écart entre deux rangs, 20 sinon. */
  p?: number;
}
/** Porte de la salle, là où le public la trouve. */
export interface Porte {
  type: 'entree' | 'sortie' | 'mixte';
  /** À qui elle sert, comme « Business et First ». */
  nom?: string;
  x: number;
  z: number;
  /** Direction du mur, en degrés ; vers le milieu de la salle sinon. */
  o?: number;
}
/** Porte réglée pour un événement. */
export interface PorteEvenement extends Omit<Porte, 'x' | 'z'> {
  /** Absents sans plan de salle (places non numérotées). */
  x?: number;
  z?: number;
  /** Catégories qui passent par là ; absent, tout le monde. */
  pour?: number[];
}
const SCENES = [
  'ronde',
  'lagune',
  'halle',
  'arene',
  'concert',
  'dome',
] as const;
type Scene = (typeof SCENES)[number];
export interface Plan {
  /** Places non numérotées : une zone par catégorie, sans plan de salle. */
  placement?: 'libre';
  /** Ouverture des gradins autour de la scène, en degrés ; 120 sinon. */
  span?: number;
  /** Rangs droits, parallèles à la scène ; en arc sinon. */
  rangs?: 'droits';
  /**
   * Scène ronde ; ronde sous une voile devant la lagune (Anoumabo) ;
   * large sous une voûte (Parc des expositions) ; terrain au centre, public
   * tout autour (Palais des sports) ; la même avec la scène à un bout ; rideau doré
   * sous une coupole ajourée (Palais des congrès).
   */
  scene?: Scene;
  portes?: Porte[];
  rings: {
    /** Distance du premier rang à la scène ; calculée si elle manque. */
    start?: number;
    /** « arene » et « concert » : côté du terrain, « face » sinon. « sol » : sur le terrain, en concert seulement. */
    cote?: 'face' | 'fond' | 'gauche' | 'droite' | 'sol';
    /** Public tout autour : tribune droite ; gradin en arc sinon. */
    rangs?: 'droits';
    /** Public tout autour : ouverture d'un gradin en arc, 120 degrés sinon. */
    span?: number;
    blocks: Block[];
  }[];
}
/** Pour chaque bloc, la catégorie de chaque rang ; -1 = pas en vente. */
export type Zones = Record<string, number[]>;

/**
 * Places gardées pour des billets papier, vendues hors de 8Tickets. Par bloc, des
 * suites « du … au … » : les places sont comptées depuis le premier rang.
 */
export type Papier = Record<string, [number, number][]>;

export const MAX_PLACES = 10_000;
/** Sans plan à dessiner, un événement en plein air peut être bien plus grand. */
export const MAX_LIBRES = 50_000;
export const COLORS = [
  '#E31837',
  '#FF93A3',
  '#FFFFFF',
  '#FFC24B',
  '#6FD3C7',
  '#8FA8FF',
  '#B78CFF',
  '#8BD46B',
];

const COTES = ['face', 'fond', 'gauche', 'droite', 'sol'] as const;

export const blocksOf = (plan: Plan) => plan.rings.flatMap((r) => r.blocks);

/** Dernier numéro des rangs précédents, si la numérotation continue. */
const devant = (b: Block, row: number) =>
  b.rows!.slice(0, row).reduce((n, x) => n + x, 0);
const avant = (b: Block, row: number) => (b.suite ? devant(b, row) : 0);

/** Nombre de places de chaque rang, sans les sièges retirés. */
const counts = (b: Block) =>
  b.rows
    ? b.rows.map(
        (n, row) =>
          n - (b.sans ?? []).filter((s) => s.startsWith(`${row + 1}-`)).length,
      )
    : [b.capacity!];

/** Toutes les places. Assis « C2-14 » ou « C Business2-31 », debout « Fosse/12 ». */
export const placesOf = (plan: Plan) =>
  blocksOf(plan).flatMap((b) =>
    b.rows
      ? b.rows.flatMap((n, row) =>
          Array.from({ length: n }, (_, i) => ({
            id: `${b.id}${row + 1}-${avant(b, row) + i + 1}`,
            block: b.id,
            row,
            /** Rang de la place dans son bloc, pour `Papier`. */
            n: devant(b, row) + i + 1,
            standing: false,
          })).filter((_, i) => !b.sans?.includes(`${row + 1}-${i + 1}`)),
        )
      : Array.from({ length: b.capacity! }, (_, i) => ({
          id: `${b.id}/${i + 1}`,
          block: b.id,
          row: 0,
          n: i + 1,
          standing: true,
        })),
  );

export function sizes(plan: Plan) {
  let [seated, standing] = [0, 0];
  for (const b of blocksOf(plan)) {
    if (b.rows) seated += counts(b).reduce((n, x) => n + x, 0);
    else standing += b.capacity!;
  }
  return { seated, standing };
}

const surPapier = (papier: Papier, p: { block: string; n: number }) =>
  !!papier[p.block]?.some(([a, b]) => p.n >= a && p.n <= b);

/** Places gardées pour des billets papier. */
export const papierOf = (plan: Plan, papier: Papier) =>
  Object.keys(papier).length
    ? placesOf(plan)
        .filter((p) => surPapier(papier, p))
        .map((p) => p.id)
    : [];

/** Places en vente en ligne et leur catégorie. */
export function onSale(plan: Plan, zones: Zones, papier: Papier = {}) {
  const open = new Map<string, number>();
  for (const p of placesOf(plan)) {
    if (surPapier(papier, p)) continue;
    const category = zones[p.block]?.[p.row] ?? -1;
    if (category >= 0) open.set(p.id, category);
  }
  return open;
}

/** Nombre de places en vente en ligne dans chaque catégorie. */
export function capacities(
  plan: Plan,
  zones: Zones,
  categories: number,
  papier: Papier = {},
) {
  const count = Array<number>(categories).fill(0);
  if (Object.keys(papier).length) {
    for (const c of onSale(plan, zones, papier).values()) count[c]++;
    return count;
  }
  for (const b of blocksOf(plan))
    counts(b).forEach((n, row) => {
      const c = zones[b.id]?.[row] ?? -1;
      if (c >= 0) count[c] += n;
    });
  return count;
}

/** Plan d'un événement sans places numérotées, à partir du nombre de places de chaque catégorie. */
export const planLibre = (
  capacities: number[],
): { plan: Plan; zones: Zones } => ({
  plan: {
    placement: 'libre',
    rings: capacities.map((capacity, i) => ({
      blocks: [{ id: zoneLibre(i), capacity }],
    })),
  },
  zones: Object.fromEntries(capacities.map((_, i) => [zoneLibre(i), [i]])),
});
const zoneLibre = (i: number) => `Libre ${'ABCDEFGH'[i]}`;
const ZONE_LIBRE = /^libre [a-h]$/i;

export function placeLabel(id: string) {
  const seat = /^([A-Z]{1,2}(?: \p{L}+)?)(\d+)-(\d+)$/u.exec(id);
  if (!seat) {
    const block = id.split('/')[0];
    if (ZONE_LIBRE.test(block))
      return {
        block: 'Placement libre',
        row: null,
        seat: null,
        text: 'Placement libre',
      };
    return { block, row: null, seat: null, text: `${block}, debout` };
  }
  const [, block, row, n] = seat;
  return {
    block,
    row,
    seat: n,
    text: `Bloc ${block}, rang ${row}, siège ${n}`,
  };
}

const fail = (message: string): never => {
  throw new BadRequestException(message);
};
const isInt = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Position d'un bloc, arrondie ; `undefined` si le plan se dessine tout seul. */
function checkPos(name: string, input: unknown): { pos?: Pos } {
  if (input === undefined) return {};
  const given = isObject(input) ? input : {};
  const read = (key: string, min: number, max: number) => {
    const v = given[key];
    if (typeof v !== 'number' || !(v >= min && v <= max))
      return fail(`${name} est trop loin ou mal placé sur le plan.`);
    return Math.round(v * 100) / 100;
  };
  return {
    pos: {
      x: read('x', -3000, 3000),
      z: read('z', -3000, 3000),
      o: read('o', -360, 360),
      ...(given.r !== undefined ? { r: read('r', 40, 6000) } : {}),
      ...(given.l !== undefined ? { l: read('l', 40, 12_000) } : {}),
      ...(given.h !== undefined ? { h: read('h', 0, 800) } : {}),
      ...(given.e !== undefined ? { e: read('e', 12, 40) } : {}),
      ...(given.p !== undefined ? { p: read('p', 12, 60) } : {}),
    },
  };
}

/** Sièges retirés d'un bloc, sans doublon et toujours dans le même ordre. */
function checkSans(name: string, rows: number[], input: unknown): string[] {
  if (input === undefined) return [];
  const list = Array.isArray(input) ? [...new Set<unknown>(input)] : [null];
  const off = list.map((s) => {
    const [, row, n] =
      /^([1-9]\d?)-([1-9]\d?)$/.exec(typeof s === 'string' ? s : '') ?? [];
    if (!row || !(Number(n) <= rows[Number(row) - 1]))
      return fail(`Bloc ${name} : un siège retiré n’existe pas.`);
    return [Number(row), Number(n)];
  });
  if (off.length === rows.reduce((n, x) => n + x, 0))
    fail(`Bloc ${name} : gardez au moins un siège, ou supprimez le bloc.`);
  return off.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((s) => s.join('-'));
}

/** Décalage de chaque rang ; il n'a de sens que pour un bloc placé à la main. */
function checkDec(
  name: string,
  rows: number[],
  input: unknown,
  placed: boolean,
) {
  if (input === undefined || !placed) return {};
  if (
    !Array.isArray(input) ||
    input.length !== rows.length ||
    !input.every((d) => typeof d === 'number' && Math.abs(d) <= 80)
  )
    return fail(`Bloc ${name} : le décalage des rangs n’est pas valable.`);
  const dec = (input as number[]).map((d) => Math.round(d * 100) / 100);
  return dec.some(Boolean) ? { dec } : {};
}

function checkPorte(p: unknown, placed = true) {
  const { type, nom, x, z, o } = isObject(p) ? p : {};
  const texte = typeof nom === 'string' ? nom.trim() : '';
  if (type !== 'entree' && type !== 'sortie' && type !== 'mixte')
    return fail('Dites si la porte est une entrée, une sortie ou les deux.');
  if (texte && !/^[\p{L}\d ,’'-]{1,30}$/u.test(texte))
    fail('Le nom d’une porte compte 30 lettres ou chiffres au maximum.');
  const { pos } = placed ? checkPos('Une porte', { x, z, o: o ?? 0 }) : {};
  return {
    type,
    ...(texte ? { nom: texte } : {}),
    ...(pos ? { x: pos.x, z: pos.z } : {}),
    ...(pos && o !== undefined ? { o: pos.o } : {}),
  } as const;
}
const listeDePortes = (input: unknown) =>
  !Array.isArray(input) || input.length > 20
    ? fail('Une salle compte 20 portes au maximum.')
    : (input as unknown[]);
function checkPortes(input: unknown): { portes?: Porte[] } {
  if (input === undefined) return {};
  const list = listeDePortes(input);
  return list.length ? { portes: list.map((p) => checkPorte(p) as Porte) } : {};
}
/** Les portes choisies pour un événement ; `null` : celles de la salle. */
export function checkPortesEvenement(
  plan: Plan,
  input: unknown,
  categories: number,
): PorteEvenement[] | null {
  if (input === undefined || input === null) return null;
  return listeDePortes(input).map((p) => {
    const porte = checkPorte(p, plan.placement !== 'libre');
    if (!porte.nom)
      return fail('Donnez un nom à chaque porte : il est écrit sur le billet.');
    const { pour } = p as { pour?: unknown };
    if (pour === undefined) return porte;
    if (!Array.isArray(pour) || !pour.every((c) => isInt(c, 0, categories - 1)))
      return fail('Vérifiez les catégories de chaque porte.');
    const list = [...new Set(pour as number[])].sort((a, b) => a - b);
    // Toutes les catégories, ou aucune : c'est une porte pour tout le monde.
    return list.length && list.length < categories
      ? { ...porte, pour: list }
      : porte;
  });
}

/** Le plan d'un événement, avec ses propres portes s'il en a. */
export function planOf(event: {
  plan: Plan;
  portes: PorteEvenement[] | null;
}): Plan {
  if (!event.portes || event.plan.placement === 'libre') return event.plan;
  const plan = { ...event.plan };
  delete plan.portes;
  return event.portes.length
    ? { ...plan, portes: event.portes as Porte[] }
    : plan;
}

/** Vérifie un plan saisi et n'en garde que les champs connus. */
export function checkPlan(input: unknown): Plan {
  const rings = isObject(input) ? input.rings : null;
  if (!Array.isArray(rings) || !rings.length)
    return fail('Ajoutez au moins une rangée de blocs.');
  if (rings.length > 10) fail('Dix rangées de blocs au maximum.');
  const names = new Set<string>();
  const { span, scene, rangs } = input as Record<string, unknown>;
  if (span !== undefined && !isInt(span, 60, 240))
    fail('Les gradins s’ouvrent de 60 à 240 degrés autour de la scène.');
  const plan: Plan = {
    ...(span !== undefined ? { span: span as number } : {}),
    ...(rangs === 'droits' ? { rangs } : {}),
    ...(SCENES.includes(scene as Scene) ? { scene: scene as Scene } : {}),
    rings: rings.map((ring: unknown) => {
      const blocks = isObject(ring) ? ring.blocks : null;
      if (!Array.isArray(blocks) || !blocks.length || blocks.length > 15)
        return fail('Chaque rangée compte entre 1 et 15 blocs.');
      const {
        start,
        cote,
        rangs: droits,
        span: arc,
      } = ring as Record<string, unknown>;
      const autour = scene === 'arene' || scene === 'concert';
      const ici = COTES.find(
        (c) => c === cote && (c !== 'sol' || scene === 'concert'),
      );
      if (autour && arc !== undefined && !isInt(arc, 60, 240))
        fail('Un gradin en arc s’ouvre de 60 à 240 degrés.');
      return {
        ...(isInt(start, 200, 5000) ? { start } : {}),
        ...(autour
          ? {
              cote: ici ?? 'face',
              ...(droits === 'droits' ? { rangs: droits } : {}),
              ...(arc !== undefined ? { span: arc as number } : {}),
            }
          : {}),
        blocks: blocks.map((b: unknown): Block => {
          const { id, rows, capacity, sans, pos, suite, inverse, dec } =
            isObject(b) ? b : {};
          const name = typeof id === 'string' ? id.trim() : '';
          if (names.has(name.toLowerCase()))
            fail(`Deux blocs s’appellent « ${name} ».`);
          names.add(name.toLowerCase());
          if (rows !== undefined) {
            if (!/^[A-Z]{1,2}( \p{L}{2,12})?$/u.test(name))
              fail(
                'Un bloc assis porte une ou deux lettres majuscules, et au besoin un secteur, comme « C Business ».',
              );
            if (
              !Array.isArray(rows) ||
              !rows.length ||
              rows.length > 60 ||
              !rows.every((n) => isInt(n, 1, 80))
            )
              return fail(
                `Bloc ${name} : 1 à 60 rangs, avec 1 à 80 sièges par rang.`,
              );
            const off = checkSans(name, rows as number[], sans);
            return {
              id: name,
              rows: rows as number[],
              ...(off.length ? { sans: off } : {}),
              ...(suite === true ? { suite } : {}),
              ...(inverse === true ? { inverse } : {}),
              ...checkDec(name, rows as number[], dec, pos !== undefined),
              ...checkPos(`Le bloc ${name}`, pos),
            };
          }
          if (!/^[\p{L} ]{3,20}$/u.test(name))
            fail('Une zone debout porte un nom de 3 à 20 lettres.');
          if (ZONE_LIBRE.test(name))
            fail(`Donnez un autre nom à la zone « ${name} ».`);
          if (!isInt(capacity, 1, MAX_PLACES))
            return fail(`${name} : indiquez le nombre de personnes.`);
          return { id: name, capacity, ...checkPos(name, pos) };
        }),
      };
    }),
    ...checkPortes((input as Record<string, unknown>).portes),
  };
  const placed = blocksOf(plan).filter((b) => b.pos).length;
  if (placed && placed < blocksOf(plan).length)
    fail('Placez tous les blocs sur le plan.');
  const { seated, standing } = sizes(plan);
  if (seated + standing > MAX_PLACES)
    fail(`Une salle compte ${MAX_PLACES} places au maximum.`);
  return plan;
}

/** Vérifie l'attribution des blocs ; tout ce qui manque n'est pas en vente. */
export function checkZones(plan: Plan, input: unknown, categories: number) {
  const given = isObject(input) ? input : {};
  return Object.fromEntries(
    blocksOf(plan).map((b) => {
      const list = given[b.id];
      const length = b.rows?.length ?? 1;
      if (list === undefined) return [b.id, Array<number>(length).fill(-1)];
      if (
        !Array.isArray(list) ||
        list.length !== length ||
        !list.every((c) => isInt(c, -1, categories - 1))
      )
        return fail(
          'Le plan de la salle a changé. Rechargez la page et vérifiez vos catégories.',
        );
      return [b.id, list as number[]];
    }),
  ) as Zones;
}

/** Vérifie les suites de places papier, et les range : sans chevauchement, dans l'ordre. */
export function checkPapier(plan: Plan, input: unknown): Papier {
  const given = isObject(input) ? input : {};
  const papier: Papier = {};
  for (const b of blocksOf(plan)) {
    const list = given[b.id];
    if (list === undefined) continue;
    const max = b.capacity ?? b.rows!.reduce((n, x) => n + x, 0);
    if (
      !Array.isArray(list) ||
      list.length > 1000 ||
      !list.every(
        (s): s is [number, number] =>
          Array.isArray(s) &&
          s.length === 2 &&
          isInt(s[0], 1, max) &&
          isInt(s[1], s[0], max),
      )
    )
      return fail(
        'Le plan de la salle a changé. Rechargez la page et vérifiez les places papier.',
      );
    const suites: [number, number][] = [];
    for (const [a, z] of [...list].sort((p, q) => p[0] - q[0])) {
      const last = suites.at(-1);
      if (last && a <= last[1] + 1) last[1] = Math.max(last[1], z);
      else suites.push([a, z]);
    }
    if (suites.length) papier[b.id] = suites;
  }
  return papier;
}

const simple = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const mots = (s: string) => ` ${simple(s).replace(/[^a-z0-9]+/g, ' ')} `;

const parNom = (doors: { nom?: string }[], titre: string) =>
  [...new Set(doors.map((p) => p.nom!))]
    .map((n) =>
      /^(entrée|sortie|porte)(\s|$)/iu.test(n) ? n : `${titre} ${n}`,
    )
    .map((n, i) => (i ? n.replace(`${titre} `, '') : n))
    .join(' ou ');

/**
 * Par où passer pour cette place : la porte réservée à sa catégorie, sinon celle dont
 * le nom cite son secteur (« Business »), sa lettre de bloc (« A, B ») ou sa
 * catégorie. `null` si rien ne permet de le dire.
 */
export function entranceOf(
  event: { plan: Plan; zones: Zones; portes: PorteEvenement[] | null },
  seat: string,
  category: string,
) {
  const doors = (event.portes ?? event.plan.portes ?? []).filter(
    (p: PorteEvenement) => p.nom,
  ) as PorteEvenement[];
  if (!doors.length) return null;
  const { block, row } = placeLabel(seat);
  const zone = row === null ? seat.split('/')[0] : block;
  const rang = event.zones[zone]?.[row === null ? 0 : Number(row) - 1] ?? -1;
  const reserves = (list: PorteEvenement[]) =>
    list.filter((p) => p.pour?.includes(rang));

  const entrees = doors.filter((p) => p.type !== 'sortie');
  const ouvertes = entrees.filter((p) => !p.pour);
  const cite = (mot: string) =>
    mots(mot).trim()
      ? ouvertes.filter((p) => mots(p.nom!).includes(mots(mot)))
      : [];
  const [bloc, secteur] = block.split(' ');
  const entree =
    [
      reserves(entrees),
      row !== null && secteur ? cite(secteur) : [],
      row !== null
        ? ouvertes.filter((p) => p.nom!.split(/[^\p{L}\d]+/u).includes(bloc))
        : cite(zone),
      cite(category),
      // Portes réglées pour l'événement : celles qui sont à tout le monde.
      event.portes && ouvertes.length <= 2 ? ouvertes : [],
    ].find((l) => l.length) ?? [];
  const sortie = reserves(doors.filter((p) => p.type === 'sortie'));
  const texte = [
    entree.length ? parNom(entree, 'Entrée') : '',
    sortie.length ? parNom(sortie, entree.length ? 'sortie' : 'Sortie') : '',
  ].filter(Boolean);
  return texte.length ? texte.join(', ') : null;
}

const ARC = (23.5 * Math.PI) / 180;
/** Salle de la maquette validée : 910 places, 15 blocs. */
export const STANDARD_PLAN: Plan = {
  rings: [
    [216, 5],
    [378, 6],
    [548, 7],
  ].map(([start, rows], k) => ({
    start,
    blocks: Array.from({ length: 5 }, (_, i) => ({
      id: 'ABCDEFGHIJKLMNO'[k * 5 + i],
      rows: Array.from(
        { length: rows },
        (_, j) => Math.floor((ARC * (start + j * 20) - 20) / 17) + 1,
      ),
    })),
  })),
};
/** Trois catégories, de la plus proche à la plus éloignée, comme sur la maquette. */
export const standardZones = (categories: number): Zones =>
  Object.fromEntries(
    STANDARD_PLAN.rings.flatMap((ring, k) =>
      ring.blocks.map((b) => [
        b.id,
        b.rows!.map((_, j) =>
          Math.min(k === 2 && j < 3 ? 1 : k, categories - 1),
        ),
      ]),
    ),
  );
