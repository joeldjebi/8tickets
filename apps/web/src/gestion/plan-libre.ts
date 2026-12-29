import type { Plan, Pos } from '@/lib/api';
import { Hall } from '@/site/hall.js';
import { nomLibre } from './types-salles';

/** Calculs de l'éditeur : rien ici ne touche à l'écran. */
export type Block = Plan['rings'][number]['blocks'][number];
export type Point = [number, number];
/** Bloc tel que la salle 3D le calcule. */
export interface Forme {
  id: string;
  debout: boolean;
  droit?: boolean;
  o?: number;
  a: number;
  x: number;
  l: number;
  w: number;
  cx?: number;
  cz?: number;
  r0: number;
  r1: number;
  /** Écart entre deux sièges. */
  e?: number;
  rows: { R: number; n: number; dx?: number }[];
}
export const RAD = Math.PI / 180;
export const RANG = 20;
export const SIEGE = 17;
export const blocs = (plan: Plan) => plan.rings.flatMap((r) => r.blocks);
export const autour = (plan: Plan) => plan.scene === 'arene' || plan.scene === 'concert';
export const figer = (plan: Plan) => Hall.figer(plan) as Plan;
export const formes = (plan: Plan) => Hall.layout(plan).blocks as Forme[];
export const contour = (f: Forme, marge?: number) => Hall.contour(f, marge) as Point[];
export const emprise = (plan: Plan) => Hall.emprise(plan) as Point[];

/** Garde les sièges retirés qui existent encore. */
export const encoreLa = (rows: number[], sans: string[] = []) => {
  const list = sans.filter((s) => {
    const [row, n] = s.split('-').map(Number);
    return n <= (rows[row - 1] ?? 0);
  });
  return list.length ? list : undefined;
};
export const avecRangs = (b: Block, rows: number[]): Block => ({ ...b, rows, sans: encoreLa(rows, b.sans), dec: b.dec && rows.map((_, i) => b.dec![i] ?? b.dec!.at(-1)!) });
/** Profondeur d'un bloc, du premier au dernier rang. */
export const profondeur = (f: Forme) => f.r1 - f.r0;
export const vers = (o: number): Point => [Math.sin(o * RAD), Math.cos(o * RAD)];
const angle = (o: number) => ((((o + 180) % 360) + 360) % 360) - 180;

export const changer = (plan: Plan, fn: (b: Block) => Block): Plan => ({ ...plan, rings: plan.rings.map((r) => ({ ...r, blocks: r.blocks.map(fn) })) });
export const deplacer = (p: Pos, dx: number, dz: number): Pos => ({ ...p, x: p.x + dx, z: p.z + dz });
/** Tourne autour d'un point ; le bloc entier suit. */
export function tourner(p: Pos, degres: number, [cx, cz]: Point): Pos {
  const [s, c] = vers(degres);
  const [x, z] = [p.x - cx, p.z - cz];
  return { ...p, x: cx + x * c + z * s, z: cz - x * s + z * c, o: angle(p.o + degres) };
}
const miroir = (p: Pos): Pos => ({ ...p, x: -p.x, o: angle(-p.o) });

/** Pour chaque bloc, celui qui lui fait face de l'autre côté de la salle. */
export function jumeaux(plan: Plan) {
  const list = blocs(plan);
  const pairs = new Map<string, string>();
  for (const b of list) {
    const m = miroir(b.pos!);
    const j = list.find((c) => !!c.rows === !!b.rows && Math.hypot(c.pos!.x - m.x, c.pos!.z - m.z) < 20 && Math.abs(angle(c.pos!.o - m.o)) < 4);
    if (j) pairs.set(b.id, j.id);
  }
  return pairs;
}
/** Applique un changement aux blocs choisis, et en miroir à leurs jumeaux si demandé. */
export function appliquer(plan: Plan, ids: Set<string>, fn: (b: Block) => Block, pairs?: Map<string, string>): Plan {
  const done = new Map<string, Block>();
  for (const b of blocs(plan)) {
    if (!ids.has(b.id)) continue;
    const next = fn(b);
    // Un bloc au milieu est son propre jumeau : il reste au milieu.
    done.set(b.id, pairs?.get(b.id) === b.id ? { ...next, pos: { ...next.pos!, x: 0, o: b.pos!.o } } : next);
  }
  const mirrored = new Map<string, Block>();
  for (const [id, next] of done) {
    const j = pairs?.get(id);
    if (j && !ids.has(j)) mirrored.set(j, next);
  }
  return changer(plan, (b) => {
    const m = mirrored.get(b.id);
    if (!m) return done.get(b.id) ?? b;
    const pos = miroir(m.pos!);
    return b.rows ? { ...avecRangs(b, m.rows!), dec: m.dec?.map((d) => -d), pos } : { ...b, capacity: m.capacity, pos };
  });
}

/** Tire un côté du bloc : des sièges en plus ou en moins, l'autre côté ne bouge pas. */
export function elargir(b: Block, sens: 1 | -1, distance: number): Block {
  const p = b.pos!;
  const [s, c] = vers(p.o);
  if (!b.rows) {
    const l = Math.max(60, Math.round(p.l! + distance));
    const d = (sens * (l - p.l!)) / 2;
    return { ...b, pos: p.r ? tourner({ ...p, l }, d / p.r / RAD, [p.x - p.r * s, p.z - p.r * c]) : { ...p, l, x: p.x + d * c, z: p.z - d * s } };
  }
  const [min, max] = [Math.min(...b.rows), Math.max(...b.rows)];
  const n = Math.min(80 - max, Math.max(1 - min, Math.round(distance / (p.e ?? SIEGE))));
  if (!n) return b;
  const d = (sens * n * (p.e ?? SIEGE)) / 2;
  const milieu = p.r ? p.r + ((b.rows.length - 1) * (p.p ?? RANG)) / 2 : 0;
  return {
    ...avecRangs(
      b,
      b.rows.map((x) => x + n),
    ),
    pos: p.r ? tourner(p, d / milieu / RAD, [p.x - p.r * s, p.z - p.r * c]) : { ...p, x: p.x + d * c, z: p.z - d * s },
  };
}
/** Tire l'arrière du bloc : des rangs en plus ou en moins. */
export function allonger(b: Block, distance: number): Block {
  const rows = b.rows!;
  const n = Math.min(60, Math.max(1, rows.length + Math.round(distance / (b.pos?.p ?? RANG))));
  if (n === rows.length) return b;
  // Dans un arc, chaque nouveau rang continue de s'élargir comme les précédents.
  const pas = rows.length > 1 ? (rows.at(-1)! - rows[0]) / (rows.length - 1) : 0;
  return avecRangs(
    b,
    Array.from({ length: n }, (_, i) => rows[i] ?? Math.min(80, Math.max(1, Math.round(rows.at(-1)! + pas * (i - rows.length + 1))))),
  );
}

export function retirer(plan: Plan, ids: Set<string>): Plan {
  return { ...plan, rings: plan.rings.map((r) => ({ ...r, blocks: r.blocks.filter((b) => !ids.has(b.id)) })).filter((r) => r.blocks.length) };
}
/** Range des blocs neufs avec ceux de même genre ; une rangée en compte 15 au plus. */
export function ajouter(plan: Plan, list: Block[], sol = false): Plan {
  const rings = plan.rings.map((r) => ({ ...r, blocks: [...r.blocks] }));
  for (const b of list) {
    const ring = rings.findLast((r) => r.blocks.length < 15 && !!r.blocks[0].rows === !!b.rows && (r.cote === 'sol') === sol);
    if (ring) ring.blocks.push(b);
    else rings.push({ ...(sol && { cote: 'sol' as const }), blocks: [b] });
  }
  return { ...plan, rings };
}
/** Des copies à côté des blocs choisis, avec des noms libres, au premier endroit dégagé. */
export function dupliquer(plan: Plan, ids: Set<string>): { plan: Plan; ids: Set<string> } {
  const f = new Map(formes(plan).map((x) => [x.id, x]));
  const pris = blocs(plan).map((b) => b.id);
  const pas = Math.max(...plan.rings.flatMap((r) => r.blocks.filter((b) => ids.has(b.id)).map((b) => f.get(b.id)!)).map((x) => (x.droit ? x.l : x.w * x.r0))) + 40;
  const deja = conflits(plan);
  for (const n of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
    const essai = copies(plan, ids, f, [...pris], n * pas);
    const rouges = conflits(essai.plan);
    if (![...essai.ids].some((id) => rouges.has(id) && !deja.has(id))) return essai;
  }
  return copies(plan, ids, f, pris, pas);
}
function copies(plan: Plan, ids: Set<string>, f: Map<string, Forme>, pris: string[], decalage: number) {
  let next = plan;
  const neufs = new Set<string>();
  for (const r of plan.rings)
    for (const b of r.blocks) {
      if (!ids.has(b.id)) continue;
      const x = f.get(b.id)!;
      const p = b.pos!;
      const milieu = (x.r0 + x.r1) / 2;
      const [s, c] = vers(p.o);
      const id = nomLibre(pris, !b.rows);
      pris.push(id);
      neufs.add(id);
      const pos = p.r ? tourner(p, decalage / milieu / RAD, [p.x - p.r * s, p.z - p.r * c]) : deplacer(p, decalage * c, -decalage * s);
      next = ajouter(next, [{ ...b, id, pos }], r.cote === 'sol');
    }
  return { plan: next, ids: neufs };
}
/** Un bloc neuf, derrière tous les autres. */
export function nouveau(plan: Plan, debout: boolean): { plan: Plan; id: string } {
  const sol = debout && plan.scene === 'concert';
  const z = Math.max(...formes(plan).flatMap((f) => contour(f).map((p) => p[1]))) + 60;
  const arc = !autour(plan) && plan.rangs !== 'droits';
  const id = nomLibre(
    blocs(plan).map((b) => b.id),
    debout,
  );
  const pos: Pos = { x: 0, z, o: 0, ...(arc && { r: z }), ...(debout && { l: 300 }), ...(autour(plan) && { h: sol ? 4 : 10 }) };
  return { id, plan: ajouter(plan, [debout ? { id, capacity: 200, pos } : { id, rows: Array<number>(6).fill(10), pos }], sol) };
}

const croise = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point, [dx, dy]: Point) => {
  const cote = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  return cote(ax, ay, bx, by, cx, cy) * cote(ax, ay, bx, by, dx, dy) < 0 && cote(cx, cy, dx, dy, ax, ay) * cote(cx, cy, dx, dy, bx, by) < 0;
};
const dedans = ([x, y]: Point, poly: Point[]) => {
  let oui = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [[ax, ay], [bx, by]] = [poly[i], poly[j]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) oui = !oui;
  }
  return oui;
};
export function seTouchent(p: Point[], q: Point[]) {
  const cadre = (l: Point[]) => [Math.min(...l.map((v) => v[0])), Math.max(...l.map((v) => v[0])), Math.min(...l.map((v) => v[1])), Math.max(...l.map((v) => v[1]))];
  const [a, b] = [cadre(p), cadre(q)];
  if (a[1] < b[0] || b[1] < a[0] || a[3] < b[2] || b[3] < a[2]) return false;
  return p.some((v, i) => q.some((w, j) => croise(v, p[(i + 1) % p.length], w, q[(j + 1) % q.length]))) || dedans(p[0], q) || dedans(q[0], p);
}
/** Noms des blocs qui se touchent ou qui recouvrent la scène ou le terrain. */
export function conflits(plan: Plan): Set<string> {
  const list = formes(plan).map((f) => ({ id: f.id, p: contour(f, 2) }));
  const scene = emprise(plan);
  const out = new Set<string>();
  list.forEach((a, i) => {
    if (seTouchent(a.p, scene)) out.add(a.id);
    for (const b of list.slice(i + 1))
      if (seTouchent(a.p, b.p)) {
        out.add(a.id);
        out.add(b.id);
      }
  });
  return out;
}
/** Rectangle qui contient toute la salle : [x, z, largeur, hauteur]. */
export function cadre(plan: Plan, marge = 40): [number, number, number, number] {
  const pts = [...emprise(plan), ...(plan.portes ?? []).flatMap((p): Point[] => [-1, 1].map((s) => [p.x + s * (Hall.titrePorte(p).length * 8 + 30), p.z + 60])), ...formes(plan).flatMap((f) => contour(f))];
  const [x0, x1] = [Math.min(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[0]))];
  const [z0, z1] = [Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[1]))];
  return [x0 - marge, z0 - marge, x1 - x0 + marge * 2, z1 - z0 + marge * 2].map(Math.round) as [number, number, number, number];
}
