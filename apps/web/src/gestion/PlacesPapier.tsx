'use client';

import { useState } from 'react';
import type { Papier, Plan, Zones } from '@/lib/api';
import { nombre } from './format';
import { ajouter, compter, decrire, devant, enlever, tailleBloc } from './papier';
import { PlanSalle } from './PlanSalle';

/** Choix des places gardées pour des billets papier : elles ne se vendent pas en ligne. */
export function PlacesPapier({ plan, zones, colors, value, onChange, disabled }: { plan: Plan; zones: Zones; colors: string[]; value: Papier; onChange: (p: Papier) => void; disabled?: boolean }) {
  const blocs = plan.rings.flatMap((r) => r.blocks);
  const [id, setId] = useState(blocs[0].id);
  const [rang, setRang] = useState<number | null>(null);
  const [bornes, setBornes] = useState<[string, string] | null>(null);
  const b = blocs.find((x) => x.id === id) ?? blocs[0];

  const debout = !b.rows;
  const debut = rang === null ? 0 : devant(b, rang);
  const taille = rang === null ? tailleBloc(b) : b.rows![rang];
  // Numéros imprimés sur les sièges : ils repartent à 1 à chaque rang, ou continuent dans tout le bloc.
  const avant = b.suite ? debut : 0;
  const saisie = debout || b.suite || rang !== null;
  const [du, au] = saisie && bornes ? bornes : [String(avant + 1), String(avant + taille)];
  const [x, y] = debout ? [1, Number(au)] : [Number(du), Number(au)];
  const valable = Number.isInteger(x) && Number.isInteger(y) && x > avant && y >= x && y <= avant + taille;
  const suite: [number, number] = [x - avant + debut, y - avant + debut];

  const papier = compter(plan, value);
  const vendues = (bloc: string, row: number) => (zones[bloc]?.[row] ?? -1) >= 0;
  const enVente = blocs.reduce((n, c) => n + (c.rows ?? [c.capacity!]).reduce((m, k, row) => m + (vendues(c.id, row) ? k - (c.sans ?? []).filter((s) => s.startsWith(`${row + 1}-`)).length : 0), 0), 0);
  function choisir(bloc: string) {
    setId(bloc);
    setRang(null);
    setBornes(null);
  }
  return (
    <div className="attribue">
      <p>Touchez un bloc, puis dites quelles places vous gardez. Elles apparaissent en gris et ne se vendent plus en ligne.</p>
      <PlanSalle plan={plan} zones={zones} colors={colors} papier={value} choisi={b.id} onPick={disabled ? undefined : choisir} />
      <div className="lignepapier">
        <label>
          Bloc
          <select value={b.id} onChange={(e) => choisir(e.target.value)}>
            {blocs.map((c) => (
              <option key={c.id}>{c.id}</option>
            ))}
          </select>
        </label>
        {!debout && (
          <label>
            Rang
            <select
              value={rang ?? ''}
              onChange={(e) => {
                setRang(e.target.value === '' ? null : Number(e.target.value));
                setBornes(null);
              }}
            >
              <option value="">Tout le bloc</option>
              {b.rows!.map((_, j) => (
                <option key={j} value={j}>
                  Rang {j + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {saisie && !debout && (
          <label>
            Du siège
            <input type="number" inputMode="numeric" min={avant + 1} max={avant + taille} value={du} onChange={(e) => setBornes([e.target.value, au])} />
          </label>
        )}
        {saisie && (
          <label>
            {debout ? 'Nombre de places' : 'au siège'}
            <input type="number" inputMode="numeric" min={avant + 1} max={avant + taille} value={au} onChange={(e) => setBornes([du, e.target.value])} />
          </label>
        )}
        <button type="button" className="btn" disabled={!valable || disabled} onClick={() => onChange(ajouter(debout ? enlever(value, b.id, [1, taille]) : value, b.id, suite))}>
          Garder sur papier
        </button>
        {!!value[b.id] && (
          <button type="button" className="btn cl" disabled={!valable || disabled} onClick={() => onChange(enlever(value, b.id, debout ? [1, taille] : suite))}>
            Remettre en vente
          </button>
        )}
      </div>
      <p className="totalplaces" role="status">
        <b>{nombre(papier)}</b> places sur papier, <b>{nombre(enVente - compter(plan, value, vendues))}</b> en vente en ligne.
      </p>
      {papier > 0 && (
        <ul className="gardees">
          {blocs.flatMap((c) =>
            (value[c.id] ?? []).map((s) => (
              <li key={`${c.id}${s[0]}`}>
                <span>
                  <b>{c.rows ? `Bloc ${c.id}` : c.id}</b> : {decrire(c, s)}
                </span>
                <button type="button" className="oter" disabled={disabled} aria-label={`Remettre en vente : ${c.id}, ${decrire(c, s)}`} onClick={() => onChange(enlever(value, c.id, s))}>
                  ×
                </button>
              </li>
            )),
          )}
        </ul>
      )}
    </div>
  );
}
