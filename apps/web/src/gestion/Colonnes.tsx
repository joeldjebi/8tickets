'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import type { Installs, Stats } from '@/lib/api';
import { francs, nombre, plural, haut } from './format';

const MESURES = [
  ['ticketsXof', 'Ventes'],
  ['seats', 'Billets'],
  ['orders', 'Commandes'],
] as const;
const court = (n: number) => n.toLocaleString('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });

interface Pt {
  cle: string;
  v: number;
  /** Texte de l'infobulle : titre, valeur en gras, détails. */
  titre: string;
  valeur: string;
  details: string[];
  court: string;
}

function useLargeur() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(680);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mesure = () => setW(Math.max(260, Math.round(el.clientWidth)));
    mesure();
    const o = new ResizeObserver(mesure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, w] as const;
}

/**
 * Le cadre commun des graphiques : une seule échelle verticale à gauche, grille discrète,
 * infobulle au survol, au toucher et au clavier (flèches).
 * `aire` : une courbe ; `colonnes` : une barre par point.
 */
function Trace({ pts, genre, top, reperes, vide, libelle, bas = false }: { pts: Pt[]; genre: 'aire' | 'colonnes'; top: number; reperes?: number[]; vide?: string; libelle: string; bas?: boolean }) {
  const [ref, w] = useLargeur();
  const [actif, setActif] = useState<number | null>(null);
  const petit = w < 480;
  const h = bas ? (petit ? 170 : 200) : petit ? 210 : 280;
  const m = { g: petit ? 34 : 42, d: 10, h: 12, b: 28 };
  const iw = w - m.g - m.d;
  const ih = h - m.h - m.b;
  const n = pts.length;
  const marge = genre === 'aire' ? 10 : 0;
  const pas = genre === 'aire' ? (n > 1 ? (iw - 2 * marge) / (n - 1) : 0) : iw / n;
  // Une date sous chaque barre, ou une sur deux, trois… quand la place manque.
  const saut = Math.max(1, Math.ceil(54 / pas));
  const marques = reperes ?? pts.map((_, i) => i).filter((i) => (n - 1 - i) % saut === 0);
  const x = (i: number) => (genre === 'aire' ? m.g + (n > 1 ? marge + i * pas : iw / 2) : m.g + (i + 0.5) * pas);
  const y = (v: number) => m.h + ih - (v / top) * ih;
  const trouve = (clientX: number, el: Element) => {
    const px = clientX - el.getBoundingClientRect().left;
    const i = genre === 'aire' ? Math.round((px - marge) / (pas || 1)) : Math.floor(px / pas);
    return Math.min(n - 1, Math.max(0, i));
  };
  const cle = (e: React.KeyboardEvent) => {
    const pic = pts.reduce((b, p, i) => (p.v > pts[b].v ? i : b), 0);
    const i = actif ?? pic;
    const suite = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : e.key === 'Escape' ? null : undefined;
    if (suite === undefined) return;
    e.preventDefault();
    setActif(suite === null ? null : Math.min(n - 1, Math.max(0, suite)));
  };
  const p = actif === null ? null : pts[actif];
  const nonZero = pts.filter((q) => q.v > 0).length;
  const ligne = pts.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q.v).toFixed(1)}`).join('');
  const base = m.h + ih;
  const enHaut = p ? y(p.v) < 120 : false;
  return (
    <div className={`trace${bas ? ' bas' : ''}`} ref={ref}>
      <div role="group" tabIndex={0} aria-label={`${libelle}. Flèches gauche et droite pour parcourir les valeurs.`} onKeyDown={cle} onFocus={() => actif === null && setActif(pts.reduce((b, q, i) => (q.v > pts[b].v ? i : b), 0))} onBlur={() => setActif(null)}>
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}>
              <line x1={m.g} x2={w - m.d} y1={y(top * f)} y2={y(top * f)} className={f ? 'grille' : 'axe'} />
              <text x={m.g - 8} y={y(top * f) + 4} textAnchor="end" className="val">
                {court(top * f)}
              </text>
            </g>
          ))}
          {marques.map((i, k) => (
            <text key={i} x={genre === 'colonnes' ? Math.min(x(i), w - 20) : k === 0 ? m.g : k === marques.length - 1 && marques.length > 1 ? w - m.d : x(i)} y={h - 8} textAnchor={genre === 'colonnes' ? 'middle' : k === 0 ? 'start' : k === marques.length - 1 && marques.length > 1 ? 'end' : 'middle'} className="val">
              {pts[i].court}
            </text>
          ))}
          {genre === 'aire' && n > 0 && !vide && (
            <>
              <path d={`${ligne}L${x(n - 1).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z`} className="aire" />
              <path d={ligne} className="trait" />
              {nonZero <= 14 && pts.map((q, i) => q.v > 0 && <circle key={q.cle} cx={x(i)} cy={y(q.v)} r={3.5} className="point" />)}
            </>
          )}
          {genre === 'colonnes' &&
            pts.map((q, i) => {
              const l = Math.min(petit ? 18 : 30, pas * 0.6);
              const hh = q.v ? Math.max(2, base - y(q.v)) : 0;
              return <rect key={q.cle} x={x(i) - l / 2} y={base - hh} width={l} height={hh} rx={Math.min(4, l / 3)} className={`col${actif !== null && actif !== i ? ' pale' : ''}${actif === i ? ' vif' : ''}`} />;
            })}
          {p && actif !== null && genre === 'aire' && (
            <>
              <line x1={x(actif)} x2={x(actif)} y1={m.h} y2={base} className="repere" />
              <circle cx={x(actif)} cy={y(p.v)} r={5} className="point vif" />
            </>
          )}
          {vide && (
            <text x={m.g + iw / 2} y={m.h + ih / 2} textAnchor="middle" className="vide">
              {vide}
            </text>
          )}
          <rect
            x={m.g}
            y={0}
            width={iw}
            height={h - m.b}
            fill="transparent"
            style={{ touchAction: 'pan-y' }}
            onPointerMove={(e) => setActif(trouve(e.clientX, e.currentTarget))}
            onPointerDown={(e) => setActif(trouve(e.clientX, e.currentTarget))}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setActif(null)}
          />
        </svg>
        {p && actif !== null && (
          <div className="bulle" style={{ left: Math.min(Math.max(x(actif), 84), w - 84), top: enHaut ? y(p.v) + 16 : y(p.v) - 12, transform: `translate(-50%, ${enHaut ? '0' : '-100%'})` }}>
            <small>{p.titre}</small>
            <b>{p.valeur}</b>
            {p.details.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
        )}
      </div>
      <p className="lecteur" aria-live="polite">
        {p ? `${p.titre} : ${p.valeur}${p.details.length ? `, ${p.details.join(', ')}` : ''}` : ''}
      </p>
    </div>
  );
}

/** Installations de l'app dans le temps ; les mêmes chiffres sont dans le tableau dessous. */
export function CourbeApp({ serie, pas }: { serie: Installs['series']; pas: Installs['step'] }) {
  const mois = pas === 'month';
  const nom = (d: string) => new Date(d).toLocaleDateString('fr-FR', mois ? { month: 'long', year: 'numeric', timeZone: 'UTC' } : { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const n = serie.length;
  const pts: Pt[] = serie.map((d) => ({
    cle: d.day,
    v: d.ios + d.android,
    titre: nom(d.day),
    valeur: plural(d.ios + d.android, 'installation', 'installations'),
    details: d.ios + d.android ? [`iPhone : ${nombre(d.ios)}`, `Android : ${nombre(d.android)}`] : [],
    court: new Date(d.day).toLocaleDateString('fr-FR', mois ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  }));
  const best = Math.max(0, ...pts.map((p) => p.v));
  const reperes = n < 5 ? pts.map((_, i) => i) : [0, 1, 2, 3].map((i) => Math.round((i * (n - 1)) / 3));
  return (
    <>
      <Trace pts={pts} genre={mois || n <= 31 ? 'colonnes' : 'aire'} top={best ? haut(best) : 4} reperes={mois || n <= 31 ? undefined : reperes} vide={best ? undefined : 'Aucune installation sur cette période'} libelle={`Courbe des installations ${mois ? 'par mois' : 'par jour'}`} />
      {best > 0 && (
        <details className="detail">
          <summary>Voir les chiffres {mois ? 'mois par mois' : 'jour par jour'}</summary>
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>{mois ? 'Mois' : 'Jour'}</th>
                  <th className="n">iPhone</th>
                  <th className="n">Android</th>
                  <th className="n">Total</th>
                </tr>
              </thead>
              <tbody>
                {serie
                  .filter((d) => d.ios + d.android)
                  .reverse()
                  .map((d) => (
                    <tr key={d.day}>
                      <td>{nom(d.day)}</td>
                      <td className="n">{nombre(d.ios)}</td>
                      <td className="n">{nombre(d.android)}</td>
                      <td className="n">
                        <b>{nombre(d.ios + d.android)}</b>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}

/** Ventes dans le temps ; les mêmes chiffres sont dans le tableau dessous. */
export function Colonnes({ serie, pas, periode }: { serie: Stats['series']; pas: Stats['step']; periode: string }) {
  const [mesure, setMesure] = useState<(typeof MESURES)[number][0]>('ticketsXof');
  const mois = pas === 'month';
  const nom = (d: string) => new Date(d).toLocaleDateString('fr-FR', mois ? { month: 'long', year: 'numeric', timeZone: 'UTC' } : { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const bref = (d: string) => new Date(d).toLocaleDateString('fr-FR', mois ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const best = Math.max(0, ...serie.map((d) => d[mesure]));
  const top = best ? haut(best) : 4;
  const total = serie.reduce((n, d) => n + d[mesure], 0);
  const n = serie.length;
  const fmt = (d: Stats['series'][number], m: typeof mesure) => (m === 'ticketsXof' ? francs(d.ticketsXof) : m === 'seats' ? plural(d.seats, 'billet', 'billets') : plural(d.orders, 'commande', 'commandes'));
  const pts: Pt[] = serie.map((d) => ({
    cle: d.day,
    v: d[mesure],
    titre: nom(d.day),
    valeur: fmt(d, mesure),
    details: d.orders ? [...(mesure !== 'ticketsXof' ? [francs(d.ticketsXof)] : []), ...(mesure !== 'seats' ? [plural(d.seats, 'billet', 'billets')] : []), ...(mesure !== 'orders' ? [plural(d.orders, 'commande', 'commandes')] : [])] : [],
    court: bref(d.day),
  }));
  const reperes = n < 5 ? pts.map((_, i) => i) : [0, 1, 2, 3].map((i) => Math.round((i * (n - 1)) / 3));
  const pic = serie.find((d) => d[mesure] === best);
  return (
    <>
      <div className="mesures">
        <h2>
          Ventes {mois ? 'par mois' : 'par jour'} <small>{periode}</small>
        </h2>
        <div role="group" aria-label="Mesure affichée">
          {MESURES.map(([cle, texte]) => (
            <button key={cle} type="button" aria-pressed={mesure === cle} onClick={() => setMesure(cle)}>
              {texte}
            </button>
          ))}
        </div>
      </div>
      <p className="somme">
        Total : <b>{mesure === 'ticketsXof' ? francs(total) : mesure === 'seats' ? plural(total, 'billet', 'billets') : plural(total, 'commande', 'commandes')}</b>
      </p>
      <Trace pts={pts} genre={mois || n <= 31 ? 'colonnes' : 'aire'} top={top} reperes={mois || n <= 31 ? undefined : reperes} vide={best ? undefined : 'Aucune vente sur cette période'} libelle={`Courbe des ${mesure === 'ticketsXof' ? 'ventes' : mesure === 'seats' ? 'billets' : 'commandes'} ${mois ? 'par mois' : 'par jour'}`} />
      {pic && best > 0 && n > 2 && (
        <p className="sous pic">
          {mois ? 'Meilleur mois' : 'Meilleur jour'} : {nom(pic.day)}, {fmt(pic, mesure)}.
        </p>
      )}
      <details className="detail">
        <summary>Voir les chiffres {mois ? 'mois par mois' : 'jour par jour'}</summary>
        <div className="tableau">
          <table>
            <thead>
              <tr>
                <th>{mois ? 'Mois' : 'Jour'}</th>
                <th className="n">Commandes</th>
                <th className="n">Billets</th>
                <th className="n">Ventes</th>
              </tr>
            </thead>
            <tbody>
              {serie
                .filter((d) => d.orders)
                .reverse()
                .map((d) => (
                  <tr key={d.day}>
                    <td>{nom(d.day)}</td>
                    <td className="n">{nombre(d.orders)}</td>
                    <td className="n">{nombre(d.seats)}</td>
                    <td className="n">{francs(d.ticketsXof)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

/** Commandes par heure de la journée. */
export function HeuresGraphe({ heures }: { heures: Stats['hours'] }) {
  const max = Math.max(0, ...heures.map((h) => h.orders));
  const pts: Pt[] = heures.map((h) => ({ cle: String(h.hour), v: h.orders, titre: `De ${h.hour} h à ${h.hour + 1} h`, valeur: plural(h.orders, 'commande', 'commandes'), details: [], court: `${h.hour} h` }));
  return <Trace pts={pts} genre="colonnes" top={haut(max || 2)} reperes={[0, 6, 12, 18, 23].filter((i) => i < pts.length)} libelle={`Commandes par heure : ${heures.filter((h) => h.orders).map((h) => `${h.hour} h, ${h.orders}`).join(' ; ')}`} bas />;
}
