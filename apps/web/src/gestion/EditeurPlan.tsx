'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Plan } from '@/lib/api';
import { Hall } from '@/site/hall.js';
import { Apercu3D } from './Apercu3D';
import { EditeurBloc } from './EditeurBloc';
import { Icon } from './ico';
import { Nombre } from './Nombre';
import {
  allonger,
  appliquer,
  autour,
  avecRangs,
  type Block,
  blocs,
  cadre,
  changer,
  conflits,
  contour,
  deplacer,
  dupliquer,
  elargir,
  figer,
  type Forme,
  formes,
  jumeaux,
  nouveau,
  type Point,
  profondeur,
  retirer,
  tourner,
  vers,
} from './plan-libre';
import { nombre } from './format';
import { Bloc, placesParRang, PorteVue, retires, Scene } from './PlanSalle';
import { pente } from './types-salles';

type Porte = NonNullable<Plan['portes']>[number];
type Geste = 'porte' | 'bouger' | 'tourner' | 'droite' | 'gauche' | 'fond' | 'scene';
interface Prise {
  geste: Geste;
  depart: Point;
  /** Plan au début du geste : chaque mouvement repart de lui. */
  base: Plan;
  ids: Set<string>;
  /** Bloc attrapé. */
  id?: string;
  /** Porte attrapée. */
  porte?: number;
  pairs?: Map<string, string>;
  centre: Point;
  bouge: boolean;
}
type Guide = { x?: number; z?: number };

/** Milieu d'un bloc, du premier au dernier rang. */
const milieu = (b: Block, f: Forme): Point => {
  const [s, c] = vers(b.pos!.o);
  return [b.pos!.x + (s * profondeur(f)) / 2, b.pos!.z + (c * profondeur(f)) / 2];
};

/** Plan de la salle, modifiable à la souris, au doigt ou au clavier. */
export function EditeurPlan({
  plan: donne,
  onChange,
  onUndo,
  onRedo,
  photo,
}: {
  plan: Plan;
  onChange: (p: Plan) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  /** Posée à côté du plan. */
  photo?: React.ReactNode;
}) {
  const [brouillon, setBrouillon] = useState<Plan | null>(null);
  const [choix, setChoix] = useState<Set<string>>(new Set());
  const [porte, setPorte] = useState<number | null>(null);
  const [pareils, setPareils] = useState(false);
  const [guides, setGuides] = useState<Guide>({});
  const [decale, setDecale] = useState<Point>([0, 0]);
  const [detail, setDetail] = useState(false);
  const [erreur, setErreur] = useState('');
  const [pixel, setPixel] = useState(1);
  const svg = useRef<SVGSVGElement>(null);
  const prise = useRef<Prise | null>(null);

  const plan = brouillon ?? donne;
  const list = useMemo(() => formes(plan), [plan]);
  const rouges = useMemo(() => conflits(plan), [plan]);
  const off = useMemo(() => retires(plan), [plan]);
  // Le cadre ne bouge pas pendant un geste.
  const vue = useMemo(() => cadre(donne, 150), [donne]);
  const zoom = +Math.max(1, vue[2] / 1500).toFixed(2);
  const terrain = autour(plan);
  const laPorte = porte === null ? undefined : plan.portes?.[porte];
  const changerPorte = (base: Plan, i: number, p: Partial<Porte>): Plan => ({ ...base, portes: base.portes!.map((q, j) => (j === i ? { ...q, ...p } : q)) });
  const parId = new Map(blocs(plan).map((b) => [b.id, b]));
  // Un bloc renommé, retiré ou annulé n'est plus choisi.
  const ids = new Set([...choix].filter((id) => parId.has(id)));
  const seul = ids.size === 1 ? parId.get([...ids][0]) : undefined;
  const formeSeule = seul && list.find((f) => f.id === seul.id);

  const point = (e: { clientX: number; clientY: number }): Point => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };
  /** Change les blocs choisis, et ceux d'en face si « Les deux côtés pareils » est coché. */
  function modifier(fn: (b: Block) => Block) {
    const base = figer(donne);
    onChange(appliquer(base, ids, fn, pareils ? jumeaux(base) : undefined));
  }
  function supprimer() {
    const base = figer(donne);
    const cible = new Set(ids);
    if (pareils) for (const [id, j] of jumeaux(base)) if (ids.has(id)) cible.add(j);
    if (cible.size >= blocs(base).length) return setErreur('Gardez au moins un bloc.');
    setChoix(new Set());
    onChange(retirer(base, cible));
  }
  function poser(debout: boolean) {
    const r = nouveau(figer(donne), debout);
    onChange(r.plan);
    setChoix(new Set([r.id]));
  }
  /** Une porte neuve, sur le côté de la salle ; il reste à la glisser à sa place. */
  function poserPorte() {
    const portes = donne.portes ?? [];
    if (portes.length >= 20) return setErreur('Une salle compte 20 portes au maximum.');
    onChange({ ...donne, portes: [...portes, { type: 'entree', x: vue[0] + 150, z: Math.round(vue[1] + vue[3] / 2 + ((portes.length % 5) - 2) * 90 * zoom) }] });
    setChoix(new Set());
    setPorte(portes.length);
  }
  function retirerPorte() {
    const portes = donne.portes!.filter((_, i) => i !== porte);
    setPorte(null);
    onChange({ ...donne, portes: portes.length ? portes : undefined });
  }
  function prendrePorte(e: React.PointerEvent, i: number) {
    if (e.button) return;
    e.stopPropagation();
    setErreur('');
    setChoix(new Set());
    setPorte(i);
    svg.current!.setPointerCapture(e.pointerId);
    prise.current = { geste: 'porte', porte: i, depart: point(e), base: donne, ids: new Set(), centre: [0, 0], bouge: false };
  }
  function copier() {
    const r = dupliquer(figer(donne), ids);
    onChange(r.plan);
    setChoix(r.ids);
  }

  function prendre(e: React.PointerEvent, geste: Geste, id?: string) {
    if (e.button) return;
    e.stopPropagation();
    setErreur('');
    setPorte(null);
    let cible = ids;
    if (geste === 'bouger' && id) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        const next = new Set(ids);
        if (!next.delete(id)) next.add(id);
        return setChoix(next);
      }
      if (!ids.has(id)) setChoix((cible = new Set([id])));
    }
    svg.current!.setPointerCapture(e.pointerId);
    const base = figer(donne);
    const f = new Map(formes(base).map((x) => [x.id, x]));
    const centres = blocs(base)
      .filter((b) => cible.has(b.id))
      .map((b) => milieu(b, f.get(b.id)!));
    const moyenne = (k: 0 | 1) => centres.reduce((n, c) => n + c[k], 0) / Math.max(1, centres.length);
    prise.current = { geste, id, depart: point(e), base, ids: cible, pairs: pareils ? jumeaux(base) : undefined, centre: [moyenne(0), moyenne(1)], bouge: false };
  }

  function bouger(e: React.PointerEvent) {
    const g = prise.current;
    if (!g) return;
    const [x, z] = point(e);
    let [dx, dz] = [x - g.depart[0], z - g.depart[1]];
    // Un simple appui ne déplace rien.
    if (!g.bouge && Math.hypot(dx, dz) < 6 * zoom) return;
    g.bouge = true;
    const appliquerA = (fn: (b: Block) => Block) => setBrouillon(appliquer(g.base, g.ids, fn, g.pairs));
    if (g.geste === 'porte') {
      const q = g.base.portes![g.porte!];
      return setBrouillon(changerPorte(g.base, g.porte!, { x: Math.round(q.x + dx), z: Math.round(q.z + dz) }));
    }
    if (g.geste === 'scene') {
      if (Math.abs(dx) < 14 * zoom) dx = 0;
      setGuides(dx ? {} : { x: 0 });
      return setDecale([dx, dz]);
    }
    if (g.geste === 'bouger') {
      const f = new Map(formes(g.base).map((q) => [q.id, q]));
      const tous = blocs(g.base);
      const tenu = tous.find((b) => b.id === g.id)!;
      const [cx, cz] = milieu(tenu, f.get(tenu.id)!);
      const autres = tous.filter((b) => !g.ids.has(b.id) && !(g.pairs && g.ids.has(g.pairs.get(b.id) ?? '')));
      const guide: Guide = {};
      if (!e.altKey) {
        // S'aligne sur l'axe de la salle, ou sur le milieu ou le premier rang d'un autre bloc.
        const proche = (v: number, l: number[]) => l.reduce<number | undefined>((m, w) => (Math.abs(w - v) < 10 * zoom && (m === undefined || Math.abs(w - v) < Math.abs(m - v)) ? w : m), undefined);
        const m = autres.map((b) => milieu(b, f.get(b.id)!));
        const gx = proche(cx + dx, [0, ...m.map((p) => p[0])]);
        const gz = proche(
          cz + dz,
          m.map((p) => p[1]),
        );
        if (gx !== undefined) {
          dx = gx - cx;
          guide.x = gx;
        }
        if (gz !== undefined) {
          dz = gz - cz;
          guide.z = gz;
        } else {
          const devant = proche(
            tenu.pos!.z + dz,
            autres.map((b) => b.pos!.z),
          );
          if (devant !== undefined) {
            dz = devant - tenu.pos!.z;
            guide.z = devant;
          }
        }
      }
      setGuides(guide);
      return appliquerA((b) => ({ ...b, pos: deplacer(b.pos!, dx, dz) }));
    }
    if (g.geste === 'tourner') {
      const cap = (p: Point) => (Math.atan2(p[0] - g.centre[0], p[1] - g.centre[1]) * 180) / Math.PI;
      const premier = blocs(g.base).find((b) => g.ids.has(b.id))!.pos!.o;
      const brut = cap([x, z]) - cap(g.depart);
      // Par pas de 5 degrés, sauf avec Alt.
      const d = e.altKey ? brut : Math.round((premier + brut) / 5) * 5 - premier;
      return appliquerA((b) => ({ ...b, pos: tourner(b.pos!, d, g.centre) }));
    }
    appliquerA((b) => {
      const [s, c] = vers(b.pos!.o);
      if (g.geste === 'fond') return allonger(b, dx * s + dz * c);
      const sens = g.geste === 'droite' ? 1 : -1;
      return elargir(b, sens, sens * (dx * c - dz * s));
    });
  }

  function lacher() {
    const g = prise.current;
    prise.current = null;
    setGuides({});
    if (g?.geste === 'scene') {
      // La scène reste l'origine du plan : ce sont les blocs qui reculent d'autant.
      if (g.bouge)
        onChange({
          ...changer(g.base, (b) => ({ ...b, pos: deplacer(b.pos!, -decale[0], -decale[1]) })),
          portes: g.base.portes?.map((p) => ({ ...p, x: p.x - decale[0], z: p.z - decale[1] })),
        });
      setDecale([0, 0]);
    } else if (g?.bouge && brouillon) onChange(brouillon);
    setBrouillon(null);
  }
  function abandonner() {
    prise.current = null;
    setGuides({});
    setDecale([0, 0]);
    setBrouillon(null);
  }

  function touche(e: React.KeyboardEvent) {
    const pas = e.shiftKey ? 20 : 5;
    const d = { ArrowLeft: [-pas, 0], ArrowRight: [pas, 0], ArrowUp: [0, -pas], ArrowDown: [0, pas] }[e.key];
    if (e.key === 'Escape') {
      abandonner();
      setChoix(new Set());
      setPorte(null);
    } else if (laPorte && d) onChange(changerPorte(donne, porte!, { x: laPorte.x + d[0], z: laPorte.z + d[1] }));
    else if (laPorte && (e.key === 'Delete' || e.key === 'Backspace')) retirerPorte();
    else if (!ids.size) return;
    else if (d) modifier((b) => ({ ...b, pos: deplacer(b.pos!, d[0], d[1]) }));
    else if (e.key === 'Delete' || e.key === 'Backspace') supprimer();
    else return;
    e.preventDefault();
  }
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || (e.target as HTMLElement).closest('input,textarea,dialog')) return;
      e.preventDefault();
      (e.shiftKey ? onRedo : onUndo)?.();
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [onUndo, onRedo]);

  // Au doigt : glisser un bloc le déplace, glisser à côté fait défiler la page.
  useEffect(() => {
    const el = svg.current!;
    const retenir = (e: TouchEvent) => {
      if (e.touches.length === 1 && (e.target as Element).closest('.bloc,.prenable,.poignees')) e.preventDefault();
    };
    const mesurer = () => setPixel(1 / (el.getScreenCTM()?.a || 1));
    const taille = new ResizeObserver(mesurer);
    el.addEventListener('touchstart', retenir, { passive: false });
    taille.observe(el);
    mesurer();
    return () => {
      el.removeEventListener('touchstart', retenir);
      taille.disconnect();
    };
  }, [vue]);

  // Cadre et poignées autour des blocs choisis.
  const points = list.filter((f) => ids.has(f.id)).flatMap((f) => contour(f, 14));
  const boite = points.length ? [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))] : null;
  const libre = seul && Hall.libre(plan) ? seul : seul && blocs(figer(plan)).find((b) => b.id === seul.id);
  // Jamais moins de 10 pixels de rayon à l'écran, pour rester prenables au doigt.
  const r = Math.max(15 * zoom, 10 * pixel);
  let poignees: { geste: Geste; at: Point }[] = [];
  if (libre && formeSeule) {
    const [s, c] = vers(libre.pos!.o);
    const [mx, mz] = milieu(libre, formeSeule);
    const f = formeSeule;
    const long = profondeur(f) / 2;
    const demi = f.droit ? f.l / 2 : f.w * ((f.r0 + f.r1) / 2);
    const cote = (sens: number): Point => {
      if (f.droit) return [mx + sens * (demi + r + 7) * c, mz - sens * (demi + r + 7) * s];
      const R = (f.r0 + f.r1) / 2;
      const a = f.a + sens * (f.w / 2 + (r + 7) / R);
      return [(f.cx ?? 0) + Math.sin(a) * R, (f.cz ?? 0) + Math.cos(a) * R];
    };
    poignees = [
      { geste: 'gauche', at: cote(-1) },
      { geste: 'droite', at: cote(1) },
      ...(seul!.rows ? [{ geste: 'fond' as const, at: [mx + s * (long + r + 13), mz + c * (long + r + 13)] as Point }] : []),
    ];
  }
  const total = blocs(plan).reduce((n, b) => n + placesParRang(b).reduce((m, x) => m + x, 0), 0);
  const debout = blocs(plan).reduce((n, b) => n + (b.rows ? 0 : b.capacity!), 0);
  const rangee = seul && plan.rings.find((r) => r.blocks.some((b) => b.id === seul.id));

  return (
    <div className="editplan">
      <section className="carte">
        <div className="tete">
          <h2>{nombre(total)} places</h2>
          <span>
            {nombre(total - debout)} assises, {nombre(debout)} debout
          </span>
        </div>
        <div className="barre">
          <button type="button" onClick={() => poser(false)}>
            + Bloc assis
          </button>
          <button type="button" onClick={() => poser(true)}>
            + Zone debout
          </button>
          <button type="button" onClick={poserPorte}>
            + Porte
          </button>
          <button type="button" disabled={!onUndo} onClick={onUndo}>
            <Icon name="annuler" />
            Annuler
          </button>
          <button type="button" disabled={!onRedo} onClick={onRedo}>
            <Icon name="retablir" />
            Rétablir
          </button>
          <label className="bascule">
            <input type="checkbox" role="switch" checked={pareils} onChange={(e) => setPareils(e.target.checked)} />
            <span>Les deux côtés pareils</span>
          </label>
        </div>
        <svg
          ref={svg}
          className="plan editable"
          viewBox={vue.join(' ')}
          tabIndex={0}
          role="application"
          aria-label="Plan modifiable. Choisissez un bloc, puis utilisez les flèches pour le déplacer."
          onPointerDown={() => {
            setChoix(new Set());
            setPorte(null);
          }}
          onPointerMove={bouger}
          onPointerUp={lacher}
          onPointerCancel={abandonner}
          onKeyDown={touche}
        >
          <line className="axe" x1={0} x2={0} y1={vue[1]} y2={vue[1] + vue[3]} />
          <g transform={`translate(${decale.join(' ')})`} className={terrain ? undefined : 'prenable'} onPointerDown={terrain ? undefined : (e) => prendre(e, 'scene')}>
            <Scene plan={plan} zoom={zoom} />
          </g>
          {list.map((f) => (
            <g
              key={f.id}
              className={`bloc${ids.has(f.id) ? ' choisi' : ''}${rouges.has(f.id) ? ' rouge' : ''}`}
              tabIndex={0}
              role="button"
              aria-pressed={ids.has(f.id)}
              aria-label={f.debout ? f.id : `Bloc ${f.id}`}
              onPointerDown={(e) => prendre(e, 'bouger', f.id)}
              onDoubleClick={() => setDetail(true)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                setChoix(new Set([f.id]));
              }}
            >
              <Bloc b={f} zoom={zoom} sans={off.get(f.id)} inverse={parId.get(f.id)?.inverse} color={() => (rouges.has(f.id) ? '#FF4B2B' : ids.has(f.id) ? '#FFFFFF' : '#FF93A3')} />
            </g>
          ))}
          {plan.portes?.map((p, i) => (
            <g
              key={i}
              className={`bloc${porte === i ? ' choisi' : ''}`}
              tabIndex={0}
              role="button"
              aria-pressed={porte === i}
              aria-label={Hall.titrePorte(p)}
              onPointerDown={(e) => prendrePorte(e, i)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                setChoix(new Set());
                setPorte(i);
              }}
            >
              <PorteVue p={p} zoom={zoom} />
            </g>
          ))}
          {guides.x !== undefined && <line className="guide" x1={guides.x} x2={guides.x} y1={vue[1]} y2={vue[1] + vue[3]} />}
          {guides.z !== undefined && <line className="guide" y1={guides.z} y2={guides.z} x1={vue[0]} x2={vue[0] + vue[2]} />}
          {boite && (
            <g className="poignees">
              <rect x={boite[0]} y={boite[1]} width={boite[2] - boite[0]} height={boite[3] - boite[1]} rx={8} />
              <g transform={`translate(${boite[2] + r * 1.6} ${boite[1] - r * 1.6})`} onPointerDown={(e) => prendre(e, 'tourner')} className="tourne">
                <title>Tourner</title>
                <circle r={r * 1.25} />
                <path transform={`scale(${r / 15})`} d="M6 -5A8 8 0 1 0 8 2M7 -11V-4H0" />
              </g>
              {poignees.map(({ geste, at }) => (
                <g key={geste} transform={`translate(${at.join(' ')})`} onPointerDown={(e) => prendre(e, geste)} className="tire">
                  <title>{geste === 'fond' ? 'Tirer pour ajouter des rangs' : seul!.rows ? 'Tirer pour ajouter des sièges' : 'Tirer pour élargir'}</title>
                  <circle r={r} />
                  <text transform={`scale(${r / 15})`} y="7">
                    +
                  </text>
                </g>
              ))}
            </g>
          )}
        </svg>
        <p className="erreur" role="alert">
          {erreur || (rouges.size ? `Trop près : ${[...rouges].slice(0, 6).join(', ')}${rouges.size > 6 ? '…' : ''}. Écartez les blocs en rouge.` : '')}
        </p>
        <p className="aide">
          Glissez un bloc{terrain ? '' : ' ou la scène'} pour le déplacer. Tirez un rond « + » pour ajouter ou enlever des sièges et des rangs. Maj + clic choisit plusieurs blocs.
        </p>
      </section>
      <div className="panneau">
        {photo}
        <section className="carte">
          {laPorte && (
            <>
              <h2>{Hall.titrePorte(laPorte)}</h2>
              <div className="lot">
                <label>
                  Cette porte sert à
                  <select value={laPorte.type} onChange={(e) => onChange(changerPorte(donne, porte!, { type: e.target.value as Porte['type'] }))}>
                    <option value="entree">Entrer</option>
                    <option value="sortie">Sortir</option>
                    <option value="mixte">Entrer et sortir</option>
                  </select>
                </label>
                <label>
                  Pour qui (facultatif)
                  <input key={porte} defaultValue={laPorte.nom ?? ''} maxLength={30} placeholder="Business et First" onBlur={(e) => onChange(changerPorte(donne, porte!, { nom: e.target.value.trim() || undefined }))} />
                </label>
              </div>
              <div className="outilsbloc">
                <button type="button" className="btn cl" onClick={retirerPorte}>
                  Supprimer la porte
                </button>
              </div>
            </>
          )}
          {!ids.size && !laPorte && (
            <>
              <h2>Modifier</h2>
              <p className="aide">Touchez un bloc ou une porte sur le plan pour le modifier ici.</p>
            </>
          )}
          {ids.size > 1 && <h2>{ids.size} blocs choisis</h2>}
          {seul && libre && (
            <>
              <h2>{seul.rows ? `Bloc ${seul.id}` : seul.id}</h2>
              <div className="lot">
                {seul.rows ? (
                  <>
                    <Nombre nom="Rangs" valeur={seul.rows.length} max={60} onChange={(n) => modifier((b) => avecRangs(b, pente(n, b.rows![0], b.rows!.at(-1)!)))} />
                    <Nombre nom="Direction (degrés)" valeur={Math.round(libre.pos!.o)} min={-180} max={180} onChange={(n) => modifier((b) => ({ ...b, pos: { ...b.pos!, o: n } }))} />
                    <Nombre nom="Sièges au 1er rang" valeur={seul.rows[0]} max={80} onChange={(n) => modifier((b) => avecRangs(b, pente(b.rows!.length, n, b.rows!.at(-1)!)))} />
                    <Nombre nom="Au dernier rang" valeur={seul.rows.at(-1)!} max={80} onChange={(n) => modifier((b) => avecRangs(b, pente(b.rows!.length, b.rows![0], n)))} />
                  </>
                ) : (
                  <>
                    <Nombre nom="Personnes" valeur={seul.capacity!} max={10000} onChange={(capacity) => modifier((b) => ({ ...b, capacity }))} />
                    <Nombre nom="Direction (degrés)" valeur={Math.round(libre.pos!.o)} min={-180} max={180} onChange={(n) => modifier((b) => ({ ...b, pos: { ...b.pos!, o: n } }))} />
                  </>
                )}
                {terrain && rangee?.cote !== 'sol' && (
                  <Nombre nom="Hauteur du 1er rang" valeur={Math.round(libre.pos!.h ?? 10)} min={0} max={800} onChange={(h) => modifier((b) => ({ ...b, pos: { ...b.pos!, h } }))} />
                )}
              </div>
            </>
          )}
          {ids.size > 0 && (
            <div className="outilsbloc">
              {seul && (
                <button type="button" className="btn or" onClick={() => setDetail(true)}>
                  {seul.rows ? 'Nom et sièges un par un' : 'Changer le nom'}
                </button>
              )}
              {rangee && rangee.blocks.length > 1 && (
                <button type="button" className="btn cl" onClick={() => setChoix(new Set(rangee.blocks.map((b) => b.id)))}>
                  Choisir toute la rangée
                </button>
              )}
              <button type="button" className="btn cl" onClick={copier}>
                Dupliquer
              </button>
              <button type="button" className="btn cl" onClick={supprimer}>
                Supprimer
              </button>
            </div>
          )}
        </section>
        <Apercu3D plan={plan} bloc={seul?.id} />
      </div>
      {detail && seul && (
        <EditeurBloc
          block={seul}
          pris={blocs(donne)
            .map((b) => b.id)
            .filter((id) => id !== seul.id)}
          onChange={(next) => {
            onChange(changer(donne, (b) => (b.id === seul.id ? next : b)));
            setChoix(new Set([next.id]));
          }}
          onClose={() => setDetail(false)}
        />
      )}
    </div>
  );
}
