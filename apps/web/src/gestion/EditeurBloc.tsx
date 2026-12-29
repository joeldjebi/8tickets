'use client';

import { useEffect, useRef, useState } from 'react';
import type { Plan } from '@/lib/api';
import { nombre } from './format';
import { Nombre } from './Nombre';
import { encoreLa } from './plan-libre';
import { placesParRang } from './PlanSalle';

type Block = Plan['rings'][number]['blocks'][number];

/** Un bloc : son nom, ses rangs, ses sièges un par un. */
export function EditeurBloc({
  block,
  pris,
  onChange,
  onClose,
}: {
  block: Block;
  /** Noms des autres blocs. */
  pris: string[];
  onChange: (b: Block) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  useEffect(() => ref.current?.showModal(), []);
  const { rows } = block;
  const sieges = placesParRang(block);
  const total = sieges.reduce((n, x) => n + x, 0);

  /** Numéro écrit sur un siège : il continue d'un rang à l'autre si le bloc le demande. */
  const numero = (j: number, i: number) => (block.suite ? rows!.slice(0, j).reduce((n, x) => n + x, 0) : 0) + i + 1;

  function rename(input: HTMLInputElement) {
    const id = rows ? input.value.trim().replace(/^\p{L}+/u, (l) => l.toUpperCase()) : input.value.trim();
    const bad = !(rows ? /^[A-Z]{1,2}( \p{L}{2,12})?$/u : /^[\p{L} ]{3,20}$/u).test(id)
      ? rows
        ? 'Une ou deux lettres, comme A ou AB, et au besoin un secteur : C Business.'
        : 'De 3 à 20 lettres, comme Fosse.'
      : pris.some((p) => p.toLowerCase() === id.toLowerCase())
        ? `« ${id} » existe déjà dans cette salle.`
        : '';
    setError(bad);
    if (bad) input.value = block.id;
    else {
      input.value = id;
      if (id !== block.id) onChange({ ...block, id });
    }
  }
  function setRows(next: number[], sans = block.sans, dec = block.dec) {
    const off = encoreLa(next, sans) ?? [];
    // Il reste toujours au moins une place.
    if (off.length < next.reduce((n, x) => n + x, 0)) onChange({ ...block, rows: next, sans: off.length ? off : undefined, dec: dec && next.map((_, i) => dec[i] ?? 0) });
  }
  const bascule = (id: string) => setRows(rows!, block.sans?.includes(id) ? block.sans.filter((s) => s !== id) : [...(block.sans ?? []), id]);
  /** Les rangs suivants avancent d'un numéro, avec leurs sièges retirés. */
  const retirerRang = (j: number) =>
    setRows(
      rows!.toSpliced(j, 1),
      block.sans?.flatMap((s) => {
        const [row, n] = s.split('-').map(Number);
        return row === j + 1 ? [] : [`${row > j + 1 ? row - 1 : row}-${n}`];
      }),
      block.dec?.toSpliced(j, 1),
    );

  return (
    <dialog ref={ref} className="editeur" aria-labelledby="editeur-titre" onClose={onClose} onClick={(e) => e.target === e.currentTarget && ref.current?.close()}>
      <div>
        <div className="tete">
          <h2 id="editeur-titre">{rows ? `Bloc ${block.id}` : block.id}</h2>
          <span>{nombre(total)} places</span>
        </div>
        <div className="lot">
          <label>
            Nom
            <input key={block.id} defaultValue={block.id} maxLength={rows ? 15 : 20} onBlur={(e) => rename(e.currentTarget)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          </label>
          {!rows && <Nombre nom="Nombre de personnes" valeur={block.capacity!} max={10000} onChange={(capacity) => onChange({ ...block, capacity })} />}
        </div>
        <p className="erreur" role="alert">
          {error}
        </p>
        {rows && (
          <>
            <label className="bascule">
              <input type="checkbox" role="switch" checked={!!block.suite} onChange={(e) => onChange({ ...block, suite: e.target.checked || undefined })} />
              <span>Les numéros continuent d’un rang à l’autre</span>
            </label>
            <label className="bascule">
              <input type="checkbox" role="switch" checked={!!block.inverse} onChange={(e) => onChange({ ...block, inverse: e.target.checked || undefined })} />
              <span>Le numéro 1 est de l’autre côté</span>
            </label>
            <p className="aide">
              Touchez un siège pour le retirer, touchez-le encore pour le remettre : les autres gardent leur numéro. Les boutons − et + enlèvent ou ajoutent un siège au bout du rang.
            </p>
            <ol className="rangs">
              {rows.map((n, j) => (
                <li key={j}>
                  <span>Rang {j + 1}</span>
                  <button type="button" className="pas" disabled={n === 1} aria-label={`Enlever un siège au bout du rang ${j + 1}`} onClick={() => setRows(rows.with(j, n - 1))}>
                    −
                  </button>
                  <button type="button" className="pas" disabled={n === 80} aria-label={`Ajouter un siège au bout du rang ${j + 1}`} onClick={() => setRows(rows.with(j, n + 1))}>
                    +
                  </button>
                  <div>
                    {Array.from({ length: n }, (_, i) => {
                      const id = `${j + 1}-${i + 1}`;
                      return (
                        <button type="button" key={i} className="siege" aria-label={`Rang ${j + 1}, siège ${numero(j, i)}`} aria-pressed={!block.sans?.includes(id)} onClick={() => bascule(id)}>
                          {numero(j, i)}
                        </button>
                      );
                    })}
                  </div>
                  <small>{sieges[j]}</small>
                  <button type="button" className="pas" disabled={rows.length === 1} aria-label={`Supprimer le rang ${j + 1}`} onClick={() => retirerRang(j)}>
                    ×
                  </button>
                </li>
              ))}
            </ol>
            <button type="button" className="plus" disabled={rows.length === 60} onClick={() => setRows([...rows, rows.at(-1)!])}>
              Ajouter un rang
            </button>
          </>
        )}
        <div className="gestes">
          <button type="button" className="btn or" onClick={() => ref.current?.close()}>
            Terminé
          </button>
        </div>
        <p className="aide">Rien n’est gardé tant que vous n’avez pas touché « Enregistrer la salle ».</p>
      </div>
    </dialog>
  );
}
