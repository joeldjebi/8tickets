'use client';

import { useState } from 'react';
import type { Plan, Porte, PorteEvenement, Zones } from '@/lib/api';
import { Hall } from '@/site/hall.js';
import { PlanSalle } from './PlanSalle';

const NOMS = { entree: 'Entrée', sortie: 'Sortie', mixte: 'Entrée et sortie' };
const liste = (l: string[], mot = 'et') => (l.length > 1 ? `${l.slice(0, -1).join(', ')} ${mot} ${l.at(-1)}` : l[0]);

/** Entrées et sorties d'un événement, et les catégories qui passent par chacune. */
export function PortesEvenement({
  plan,
  zones,
  salle,
  value,
  onChange,
  tiers,
  disabled,
}: {
  /** Absent : places non numérotées, il n'y a rien à dessiner. */
  plan?: Plan;
  zones?: Zones;
  /** Portes de la salle, reprises tant que l'événement n'a pas les siennes. */
  salle: Porte[];
  value: PorteEvenement[] | null;
  onChange: (p: PorteEvenement[] | null) => void;
  tiers: { name: string; color: string }[];
  disabled?: boolean;
}) {
  const [choix, setChoix] = useState<number | null>(null);
  const portes: PorteEvenement[] = value ?? salle.map((p, i) => ({ ...p, nom: p.nom ?? `Porte ${i + 1}` }));
  const nom = (i: number) => tiers[i].name || `Catégorie ${i + 1}`;
  const changer = (i: number, p: Partial<PorteEvenement>) => onChange(portes.map((q, j) => (j === i ? { ...q, ...p } : q)));
  function ajouter(type: Porte['type']) {
    const n = portes.length;
    const { fond } = plan ? (Hall.layout(plan) as { fond: number }) : { fond: 0 };
    onChange([...portes, { type, nom: `Porte ${n + 1}`, ...(plan && { x: ((n % 5) - 2) * 150, z: Math.min(2900, Math.round(fond + 80)) }) }]);
    setChoix(n);
  }
  function basculer(i: number, cat: number) {
    const avant = portes[i].pour ?? [];
    const pour = avant.includes(cat) ? avant.filter((c) => c !== cat) : [...avant, cat].sort((a, b) => a - b);
    changer(i, { pour: pour.length && pour.length < tiers.length ? pour : undefined });
  }
  /** Les portes d'une catégorie : les siennes d'abord, sinon celles de tout le monde. */
  const pour = (cat: number, sortie: boolean) => {
    const l = portes.filter((p) => (sortie ? p.type === 'sortie' : p.type !== 'sortie'));
    const siennes = l.filter((p) => p.pour?.includes(cat));
    return (siennes.length ? siennes : l.filter((p) => !p.pour)).map((p) => p.nom || '…');
  };
  const choisie = choix !== null && portes[choix] ? choix : null;
  return (
    <div className="attribue">
      {plan && (
        <>
          <p>{choisie === null ? 'Touchez une porte sur le plan pour la déplacer.' : <>Touchez le plan à l’endroit de la porte <b>{portes[choisie].nom}</b>.</>}</p>
          <PlanSalle
            plan={{ ...plan, portes: portes as Porte[] }}
            zones={zones}
            colors={tiers.map((t) => t.color)}
            porteChoisie={choisie}
            onPorte={disabled ? undefined : setChoix}
            onPoser={disabled || choisie === null ? undefined : (x, z) => changer(choisie, { x, z, o: undefined })}
          />
        </>
      )}
      {!portes.length && <p>Aucune porte pour le moment. Sans porte, le billet n’indique pas par où entrer.</p>}
      <ul className="portesev">
        {portes.map((p, i) => (
          <li key={i} className={i === choisie ? 'choisie' : ''}>
            <div className="ligne">
              <label>
                Nom de la porte
                <input value={p.nom ?? ''} required maxLength={30} placeholder="Porte Nord" disabled={disabled} onFocus={() => setChoix(i)} onChange={(e) => changer(i, { nom: e.target.value })} />
              </label>
              <label>
                Elle sert de
                <select value={p.type} disabled={disabled} onFocus={() => setChoix(i)} onChange={(e) => changer(i, { type: e.target.value as Porte['type'] })}>
                  {Object.entries(NOMS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="oter"
                disabled={disabled}
                aria-label={`Retirer la porte ${p.nom}`}
                onClick={() => {
                  setChoix(null);
                  onChange(portes.filter((_, j) => j !== i));
                }}
              >
                ×
              </button>
            </div>
            <div className="qui" role="group" aria-label={`Qui passe par la porte ${p.nom}`}>
              <button type="button" aria-pressed={!p.pour} disabled={disabled} onClick={() => changer(i, { pour: undefined })}>
                Tout le monde
              </button>
              {tiers.length > 1 &&
                tiers.map((t, c) => (
                  <button type="button" key={c} aria-pressed={!!p.pour?.includes(c)} disabled={disabled} onClick={() => basculer(i, c)}>
                    <i style={{ background: t.color }} />
                    {nom(c)}
                  </button>
                ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="reste">
        {portes.length < 20 && (
          <>
            <button type="button" disabled={disabled} onClick={() => ajouter('entree')}>
              Ajouter une entrée
            </button>
            <button type="button" disabled={disabled} onClick={() => ajouter('sortie')}>
              Ajouter une sortie
            </button>
          </>
        )}
        {value && salle.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setChoix(null);
              onChange(null);
            }}
          >
            Reprendre les portes de la salle
          </button>
        )}
      </div>
      {portes.length > 0 && (
        <ul className="trajets" role="status">
          {tiers.map((t, c) => {
            const [entre, sort] = [pour(c, false), pour(c, true)];
            return (
              <li key={c} className={entre.length ? '' : 'manque'}>
                <i style={{ background: t.color }} />
                <span>
                  <b>{nom(c)}</b> {entre.length ? `entre par ${liste(entre, 'ou')}` : 'n’a pas d’entrée'}
                  {sort.length > 0 && `, sort par ${liste(sort, 'ou')}`}.
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
