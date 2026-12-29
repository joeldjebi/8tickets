import type { Papier, Plan, Zones } from '@/lib/api';
import { Hall } from '@/site/hall.js';
import { devant, surPapier } from './papier';
import { cadre, type Forme } from './plan-libre';

/** Une porte vue de haut, et son nom. */
export function PorteVue({ p, zoom }: { p: NonNullable<Plan['portes']>[number]; zoom: number }) {
  const o = p.o ?? (Math.atan2(p.x, p.z) * 180) / Math.PI;
  const titre = Hall.titrePorte(p);
  const l = titre.length * 10.5 + 26;
  return (
    <g transform={`translate(${p.x} ${p.z})`} className={`portesalle ${p.type}`}>
      <rect className="seuil" transform={`rotate(${(-o).toFixed(1)}) scale(${zoom})`} x={-26} y={-6} width={52} height={12} rx={3} />
      <g transform={`scale(${zoom}) translate(0 26)`}>
        <rect className="nom" x={-l / 2} y={-14} width={l} height={28} rx={14} />
        <text y={6}>{titre}</text>
      </g>
    </g>
  );
}

/** Nombre de places de chaque rang, sans les sièges retirés. */
export const placesParRang = (b: Plan['rings'][number]['blocks'][number]) => (b.rows ? b.rows.map((n, j) => n - (b.sans ?? []).filter((s) => s.startsWith(`${j + 1}-`)).length) : [b.capacity ?? 0]);

const at = (R: number, a: number) => `${(Math.sin(a) * R).toFixed(1)} ${(Math.cos(a) * R).toFixed(1)}`;
/** Arc centré sur `a`, vu de haut, la scène en haut. */
const arc = (R: number, a: number, half: number) => `M${at(R, a - half)}A${R.toFixed(1)} ${R.toFixed(1)} 0 0 0 ${at(R, a + half)}`;
const sector = (b: Forme) =>
  b.droit
    ? `M${(b.x - b.l / 2).toFixed(1)} ${(b.r0 - 8).toFixed(1)}h${b.l.toFixed(1)}V${(b.r1 + 8).toFixed(1)}h${(-b.l).toFixed(1)}Z`
    : `M${at(b.r0 - 8, b.a - b.w / 2)}A${(b.r0 - 8).toFixed(1)} ${(b.r0 - 8).toFixed(1)} 0 ${b.w > Math.PI ? 1 : 0} 0 ${at(b.r0 - 8, b.a + b.w / 2)}L${at(b.r1 + 8, b.a + b.w / 2)}A${(b.r1 + 8).toFixed(1)} ${(b.r1 + 8).toFixed(1)} 0 ${b.w > Math.PI ? 1 : 0} 1 ${at(b.r1 + 8, b.a - b.w / 2)}Z`;

/** Suites de sièges d'un rang, coupées là où un siège est retiré : [premier, dernier]. */
function suites(n: number, off: (seat: number) => boolean, inverse = false) {
  const list: [number, number][] = [];
  for (let s = 0; s < n; s++) {
    if (off(inverse ? n - s : s + 1)) continue;
    if (list.at(-1)?.[1] === s - 1) list.at(-1)![1] = s;
    else list.push([s, s]);
  }
  return list;
}
/** Blocs numérotés depuis l'autre côté. */
const inverses = (plan: Plan) => new Set(plan.rings.flatMap((r) => r.blocks.filter((b) => b.inverse).map((b) => b.id)));
export const retires = (plan: Plan) => new Map(plan.rings.flatMap((r) => r.blocks.map((b) => [b.id, new Set(b.sans)])));

/** La scène ou le terrain, vus de haut. */
export function Scene({ plan, zoom }: { plan: Plan; zoom: number }) {
  const { arene } = Hall.layout(plan) as { arene?: { X: number; Z: number; bout?: { z: number; k: number } } };
  const ronde = plan.scene === 'ronde' || plan.scene === 'lagune';
  const bout = arene?.bout;
  return (
    <>
      {bout ? (
        <rect className="scene" x={-480 * bout.k} y={bout.z - 190 * bout.k} width={960 * bout.k} height={286 * bout.k} />
      ) : arene ? (
        <rect className="scene" x={-arene.X} y={-arene.Z} width={arene.X * 2} height={arene.Z * 2} />
      ) : ronde ? (
        <circle className="scene" cy={-30} r={172} />
      ) : plan.scene === 'dome' ? (
        <path className="scene" d={`M${(Hall.emprise(plan) as [number, number][]).map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}Z`} />
      ) : (
        <path className="scene" d={plan.scene === 'halle' ? 'M-480 -60H480V96H-480Z' : 'M-150 14H150L128 66A150 150 0 0 1 -128 66Z'} />
      )}
      <text className="scene" transform={arene ? `translate(0 ${bout ? bout.z - 30 : 0}) scale(${zoom * 1.4})` : undefined} y={arene ? 10 : ronde ? -20 : plan.scene === 'halle' || plan.scene === 'dome' ? 28 : 50}>
        {arene && !bout ? 'Terrain' : 'Scène'}
      </text>
    </>
  );
}

/** Un bloc vu de haut : son fond, ses rangs et son nom. */
export function Bloc({ b, zoom, sans, inverse, color, rang, papier }: { b: Forme; zoom: number; sans?: Set<string>; inverse?: boolean; color: (row: number) => string; rang?: (row: number) => React.SVGProps<SVGPathElement>; /** Siège gardé pour un billet papier, compté dans son rang. */ papier?: (row: number, seat: number) => boolean }) {
  const mid = (b.r0 + b.r1) / 2;
  const e = b.e ?? 17;
  const court = b.debout ? b.id : b.id.split(' ')[0];
  // Tribune droite sur un autre côté du terrain ; arc dont le centre n'est plus la scène.
  const o = b.droit ? (b.o ?? 0) : 0;
  const tour = o ? `rotate(${((-o * 180) / Math.PI).toFixed(2)})` : b.cx || b.cz ? `translate(${b.cx!.toFixed(1)} ${b.cz!.toFixed(1)})` : undefined;
  // Arrondi : le serveur et le navigateur écrivent alors la même chose.
  const nom = (b.droit ? [Math.sin(o) * mid + Math.cos(o) * b.x, Math.cos(o) * mid - Math.sin(o) * b.x] : [(b.cx ?? 0) + Math.sin(b.a) * mid, (b.cz ?? 0) + Math.cos(b.a) * mid])
    .map((v) => v.toFixed(1))
    .join();
  const trait = ({ R, n, dx = 0 }: Forme['rows'][number], off: (seat: number) => boolean) =>
    suites(n, off, inverse)
      .map(([p, q]) => {
        const milieu = ((p + q - n + 1) / 2 + dx) * e;
        const moitie = ((q - p) * e) / 2;
        return b.droit ? `M${(b.x + milieu - moitie - 3).toFixed(1)} ${R.toFixed(1)}h${moitie * 2 + 6}` : arc(R, b.a + milieu / R, (moitie + 6) / R);
      })
      .join('');
  return (
    <>
      <path className="fondbloc" transform={tour} d={sector(b)} fill={b.debout ? color(0) : 'transparent'} />
      {!b.debout &&
        b.rows.map((r, j) => (
          <path
            key={j}
            className="rang"
            transform={tour}
            d={trait(r, (s) => !!sans?.has(`${j + 1}-${s}`))}
            stroke={color(j)}
            {...rang?.(j)}
          />
        ))}
      {papier && !b.debout && b.rows.map((r, j) => <path key={j} className="rang papier" transform={tour} d={trait(r, (s) => !!sans?.has(`${j + 1}-${s}`) || !papier(j, s))} />)}
      <g transform={`translate(${nom}) scale(${zoom})`} className="nombloc">
        <rect x={b.debout ? -court.length * 11 - 14 : -24} y="-22" width={b.debout ? court.length * 22 + 28 : 48} height="44" rx="22" />
        <text y="9">{court}</text>
      </g>
    </>
  );
}

/** Plan vu de haut : les mêmes blocs et rangs que la salle 3D du site. */
export function PlanSalle({ plan, zones, colors, parRang = false, onPick, papier, choisi, porteChoisie, onPorte, onPoser }: { plan: Plan; zones?: Zones; colors?: string[]; parRang?: boolean; onPick?: (block: string, row: number | null) => void; papier?: Papier; choisi?: string; porteChoisie?: number | null; onPorte?: (i: number) => void; /** Un point touché, dans les mesures du plan. */ onPoser?: (x: number, z: number) => void }) {
  const { blocks, fond, span, largeur, arene, libre } = Hall.layout(plan) as { blocks: Forme[]; fond: number; span: number; largeur?: number; libre?: boolean; arene?: { bout?: object } };
  const ronde = plan.scene === 'ronde' || plan.scene === 'lagune';
  // Dans une grande salle, les noms grossissent pour rester lisibles.
  const zoom = +Math.max(1, fond / 760).toFixed(2);
  const half = arene ? fond + 30 : largeur ? Math.max(largeur / 2, plan.scene === 'halle' ? 480 : 160) + 30 : Math.sin((Math.min(180, span + 0.5) * Math.PI) / 360) * fond + 24;
  // Au-delà d'un demi-cercle, les blocs du bout remontent derrière la scène.
  const top = arene?.bout ? -760 : arene ? -fond - 30 : plan.scene === 'halle' ? -80 : ronde || span > 170 ? Math.min(-215, Math.cos((span * Math.PI) / 360) * fond - 24) : 0;
  // Le cadre s'élargit pour montrer les portes et leur nom.
  const bords = libre ? cadre(plan, 24) : [-half, top, half * 2, fond + 30 - top];
  let [x0, z0, x1, z1] = [bords[0], bords[1], bords[0] + bords[2], bords[1] + bords[3]];
  for (const p of plan.portes ?? []) {
    const l = (Hall.titrePorte(p).length * 5.3 + 20) * zoom;
    [x0, z0, x1, z1] = [Math.min(x0, p.x - l), Math.min(z0, p.z - 34 * zoom), Math.max(x1, p.x + l), Math.max(z1, p.z + 50 * zoom)];
  }
  // De la marge autour, pour y poser une porte.
  if (onPorte) [x0, z0, x1, z1] = [x0 - 90 * zoom, z0 - 40 * zoom, x1 + 90 * zoom, z1 + 60 * zoom];
  const box = [x0, z0, x1 - x0, z1 - z0].map((v) => v.toFixed(1)).join(' ');
  const off = retires(plan);
  const envers = inverses(plan);
  const parId = papier && new Map(plan.rings.flatMap((r) => r.blocks.map((b) => [b.id, b])));
  const color = (id: string, row: number) => colors?.[zones?.[id]?.[row] ?? -1] ?? (zones ? '#5A3038' : '#FF93A3');
  const press = (pick: () => void) => ({
    role: 'button',
    tabIndex: 0,
    onClick: pick,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      pick();
    },
  });
  return (
    <div className="cadreplan">
      <svg
        className={`plan${onPick || onPorte ? ' actif' : ''}${onPoser ? ' poser' : ''}`}
        viewBox={box}
        role="group"
        aria-label="Plan de la salle"
        onClick={
          onPoser &&
          ((e) => {
            const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
            onPoser(Math.round(p.x), Math.round(p.y));
          })
        }
      >
        <Scene plan={plan} zoom={zoom} />
        {blocks.map((b) => {
          const name = b.debout ? b.id : `Bloc ${b.id}`;
          const whole = onPick && !(parRang && !b.debout);
          return (
            <g key={b.id} className={`bloc${choisi === b.id ? ' vise' : ''}`} {...(whole ? { ...press(() => onPick(b.id, null)), 'aria-label': name } : {})}>
              <Bloc
                b={b}
                zoom={zoom}
                sans={off.get(b.id)}
                inverse={envers.has(b.id)}
                color={(j) => color(b.id, j)}
                papier={papier?.[b.id] && ((j, s) => surPapier(papier, b.id, devant(parId!.get(b.id)!, j) + s))}
                rang={onPick && parRang ? (j) => ({ ...press(() => onPick(b.id, j)), 'aria-label': `${name}, rang ${j + 1}` }) : undefined}
              />
            </g>
          );
        })}
        {plan.portes?.map((p, i) =>
          onPorte ? (
            <g
              key={i}
              className={`bloc${porteChoisie === i ? ' choisi' : ''}`}
              {...press(() => onPorte(i))}
              onClick={(e) => {
                e.stopPropagation();
                onPorte(i);
              }}
              aria-pressed={porteChoisie === i}
              aria-label={Hall.titrePorte(p)}
            >
              <PorteVue p={p} zoom={zoom} />
            </g>
          ) : (
            <PorteVue key={i} p={p} zoom={zoom} />
          ),
        )}
      </svg>
    </div>
  );
}
