import type { Plan, Zones } from '@/lib/api';
import { Hall } from '@/site/hall.js';
import { contour, formes, RANG } from './plan-libre';
import { placesParRang } from './PlanSalle';

/** Des places à la même distance de la scène : elles vont toujours dans la même catégorie. */
interface Groupe {
  places: number;
  parts: [bloc: string, rang: number][];
}
/** Part des places de chaque catégorie, de la plus chère à la moins chère. */
const PARTS: Record<number, number[]> = { 1: [1], 2: [0.2, 0.8], 3: [0.1, 0.3, 0.6], 4: [0.08, 0.17, 0.3, 0.45] };

/** Distance de chaque bloc à la scène, ou au bord du terrain quand le public est tout autour. */
function distances(plan: Plan) {
  const { arene } = Hall.layout(plan) as { arene?: { X: number; Z: number; bout?: { z: number } } };
  const loin = (x: number, z: number) => (arene && !arene.bout ? Math.hypot(Math.max(0, Math.abs(x) - arene.X), Math.max(0, Math.abs(z) - arene.Z)) : Math.hypot(x, z - (arene?.bout?.z ?? 0)));
  return new Map(formes(plan).map((f) => [f.id, Math.min(...contour(f).map(([x, z]) => loin(x, z)))]));
}

/** Les places, de la plus proche de la scène à la plus loin, par blocs entiers ou rang par rang. */
function groupes(plan: Plan, parRang: boolean): Groupe[] {
  const d = distances(plan);
  const pas = parRang ? RANG : 40;
  const list = plan.rings
    .flatMap((r) => r.blocks)
    .flatMap((b) => {
      const rangs = placesParRang(b);
      // Les zones debout passent après les places assises : ce sont d'habitude les moins chères.
      const base = d.get(b.id)! + (b.rows ? 0 : 1e6);
      return parRang ? rangs.map((n, j) => ({ d: base + j * RANG, places: n, parts: [[b.id, j]] as Groupe['parts'] })) : [{ d: base, places: rangs.reduce((n, x) => n + x, 0), parts: rangs.map((_, j) => [b.id, j]) as Groupe['parts'] }];
    })
    .sort((a, b) => a.d - b.d);
  const out: (Groupe & { d: number })[] = [];
  for (const x of list) {
    const avant = out.at(-1);
    if (avant && x.d - avant.d < pas) {
      avant.places += x.places;
      avant.parts.push(...x.parts);
    } else out.push({ ...x, parts: [...x.parts] });
  }
  return out.filter((g) => g.places > 0);
}

/** `coupes[i]` : premier groupe qui n'est plus dans les catégories 0 à i. */
export interface Partage {
  parRang: boolean;
  coupes: number[];
}
function couper(list: Groupe[], n: number) {
  const total = list.reduce((s, g) => s + g.places, 0);
  const parts = PARTS[n];
  const coupes: number[] = [];
  let ecart = 0;
  let voulu = 0;
  for (let c = 0; c < n - 1; c++) {
    voulu += parts[c];
    // Au moins un groupe par catégorie, avant comme après.
    let mieux = (coupes[c - 1] ?? 0) + 1;
    let faux = Infinity;
    for (let k = mieux; k <= list.length - (n - 1 - c); k++) {
      const e = Math.abs(list.slice(0, k).reduce((s, g) => s + g.places, 0) / total - voulu);
      if (e < faux) [faux, mieux] = [e, k];
    }
    coupes.push(mieux);
    ecart = Math.max(ecart, faux);
  }
  return { coupes, ecart };
}
/** Répartition proposée ; rien si la salle a trop peu de rangs pour `n` catégories. */
export function repartir(plan: Plan, n: number): Partage | null {
  const blocs = groupes(plan, false);
  if (blocs.length >= n) {
    const { coupes, ecart } = couper(blocs, n);
    if (ecart <= 0.15) return { parRang: false, coupes };
  }
  const rangs = groupes(plan, true);
  return rangs.length >= n ? { parRang: true, coupes: couper(rangs, n).coupes } : null;
}
/** Les catégories posées sur le plan. `ordre` : de la plus chère à la moins chère. */
export function zonesDe(plan: Plan, { parRang, coupes }: Partage, ordre: number[]): Zones {
  const zones: Zones = Object.fromEntries(plan.rings.flatMap((r) => r.blocks).map((b) => [b.id, Array<number>(b.rows?.length ?? 1).fill(-1)]));
  groupes(plan, parRang).forEach((g, i) => {
    const c = coupes.findIndex((k) => i < k);
    for (const [bloc, rang] of g.parts) zones[bloc][rang] = ordre[c < 0 ? coupes.length : c];
  });
  return zones;
}
const borner = (plan: Plan, p: Partage, c: number, sens: 1 | -1): Partage | null => {
  const coupes = [...p.coupes];
  if (c >= coupes.length) return null;
  coupes[c] += sens;
  const avant = coupes[c - 1] ?? 0;
  const apres = coupes[c + 1] ?? groupes(plan, p.parRang).length;
  return coupes[c] > avant && coupes[c] < apres ? { ...p, coupes } : null;
};
/** Le même partage, mesuré en rangs : les catégories gardent à peu près leurs places. */
function enRangs(plan: Plan, p: Partage): Partage {
  const somme = (list: Groupe[], k: number) => list.slice(0, k).reduce((s, g) => s + g.places, 0);
  const [blocs, rangs] = [groupes(plan, false), groupes(plan, true)];
  return { parRang: true, coupes: p.coupes.map((k) => rangs.findIndex((_, i) => somme(rangs, i + 1) >= somme(blocs, k)) + 1) };
}
/** Donne plus (`1`) ou moins (`-1`) de places à la catégorie de rang `c`, prises à la suivante : un bloc, sinon un rang. */
export const deplacer = (plan: Plan, p: Partage, c: number, sens: 1 | -1): Partage | null => borner(plan, p, c, sens) ?? (p.parRang ? null : borner(plan, enRangs(plan, p), c, sens));
