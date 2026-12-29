import type { Papier, Plan } from '@/lib/api';

type Block = Plan['rings'][number]['blocks'][number];
type Suite = [number, number];

/** Places devant un rang, sièges retirés compris. */
export const devant = (b: Block, row: number) => (b.rows ?? []).slice(0, row).reduce((n, x) => n + x, 0);
export const tailleBloc = (b: Block) => b.capacity ?? devant(b, b.rows!.length);

const avec = (p: Papier, id: string, l: Suite[]): Papier => {
  const next = { ...p, [id]: l };
  if (!l.length) delete next[id];
  return next;
};
/** Retire une suite de places du papier. */
export const enlever = (p: Papier, id: string, [a, z]: Suite) =>
  avec(
    p,
    id,
    (p[id] ?? []).flatMap(([x, y]): Suite[] => (y < a || x > z ? [[x, y]] : [...(x < a ? [[x, a - 1] as Suite] : []), ...(y > z ? [[z + 1, y] as Suite] : [])])),
  );
/** Garde une suite de places pour le papier, en rejoignant ses voisines. */
export function ajouter(p: Papier, id: string, s: Suite) {
  const l: Suite[] = [];
  for (const [a, z] of [...(p[id] ?? []), s].sort((x, y) => x[0] - y[0])) {
    const d = l.at(-1);
    if (d && a <= d[1] + 1) d[1] = Math.max(d[1], z);
    else l.push([a, z]);
  }
  return avec(p, id, l);
}
export const surPapier = (p: Papier | undefined, id: string, n: number) => !!p?.[id]?.some(([a, z]) => n >= a && n <= z);

/** Nombre de places gardées, sans les sièges retirés ; `range` : seulement celles d'un rang en vente. */
export function compter(plan: Plan, p: Papier, garde?: (id: string, row: number) => boolean) {
  let total = 0;
  for (const b of plan.rings.flatMap((r) => r.blocks)) {
    if (!p[b.id]) continue;
    (b.rows ?? [b.capacity!]).forEach((n, row) => {
      if (garde && !garde(b.id, row)) return;
      const d = devant(b, row);
      for (let i = 1; i <= n; i++) if (surPapier(p, b.id, d + i) && !b.sans?.includes(`${row + 1}-${i}`)) total++;
    });
  }
  return total;
}

/** « rang 2, sièges 1 à 5 » */
export function decrire(b: Block, [a, z]: Suite) {
  const suite = (nom: string, x: number, y: number) => (x === y ? `${nom} ${x}` : `${nom}s ${x} à ${y}`);
  if (a === 1 && z === tailleBloc(b)) return b.rows ? 'tout le bloc' : 'toute la zone';
  if (!b.rows) return `${z - a + 1} places`;
  if (b.suite) return suite('siège', a, z);
  const bouts: string[] = [];
  let pleins: Suite | null = null;
  const vider = () => {
    if (pleins) bouts.push(suite('rang', pleins[0], pleins[1]));
    pleins = null;
  };
  b.rows.forEach((n, row) => {
    const d = devant(b, row);
    const [x, y] = [Math.max(a, d + 1) - d, Math.min(z, d + n) - d];
    if (x > y) return;
    if (x === 1 && y === n) pleins = [(pleins as Suite | null)?.[0] ?? row + 1, row + 1];
    else {
      vider();
      bouts.push(`rang ${row + 1}, ${suite('siège', x, y)}`);
    }
  });
  vider();
  return bouts.join(' ; ');
}
