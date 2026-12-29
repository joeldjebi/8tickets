'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { PERIODES, type Valeurs } from './filtre';

export type Champ = { nom: string; titre: string; choix: [string, string][]; tous?: string };

/**
 * Une ligne de filtres au-dessus de ce qu'elle règle. Chaque choix s'applique tout de suite et reste dans l'adresse.
 * `garde` : valeurs à conserver (l'onglet, la vue) ; `periode` : la valeur par défaut, si la page se filtre par date.
 */
export function Filtres({ champs = [], valeurs, garde = {}, chercher, periode }: { champs?: Champ[]; valeurs: Valeurs; garde?: Valeurs; chercher?: string; periode?: string }) {
  const path = usePathname();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [busy, start] = useTransition();
  const [libre, setLibre] = useState(!!(valeurs.du || valeurs.au));
  const defaut: Valeurs = periode ? { jours: periode } : {};
  const noms = [...champs.map((c) => c.nom), ...(chercher ? ['q'] : []), ...(periode ? ['du', 'au', 'jours'] : [])];
  const actif = noms.some((n) => valeurs[n] && valeurs[n] !== defaut[n]);

  const go = (v: Valeurs) => {
    clearTimeout(timer.current);
    const p = new URLSearchParams(Object.entries({ ...garde, ...v }).filter(([k, x]) => x && x !== defaut[k]));
    start(() => router.replace(p.size ? `${path}?${p}` : path, { scroll: false }));
  };
  const apply = () => {
    const v = Object.fromEntries(new FormData(form.current!)) as Valeurs;
    if (v.jours === 'dates') {
      delete v.jours;
      if (!v.du && !v.au) return; // on attend au moins une date
    }
    go(v);
  };

  return (
    <form
      ref={form}
      className="filtrage"
      role="search"
      aria-busy={busy}
      // Une adresse changée ailleurs (lien, retour) remet les champs à jour.
      key={noms.filter((n) => n !== 'q').map((n) => valeurs[n]).join('|')}
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      {chercher && (
        <label className="loupe">
          <span className="vh">Rechercher</span>
          <input
            type="search"
            name="q"
            defaultValue={valeurs.q}
            maxLength={80}
            placeholder={chercher}
            onChange={() => {
              clearTimeout(timer.current);
              timer.current = setTimeout(apply, 450);
            }}
          />
        </label>
      )}
      {periode && (
        <label>
          <span className="vh">Période</span>
          <select
            name="jours"
            defaultValue={valeurs.du || valeurs.au ? 'dates' : (valeurs.jours ?? periode)}
            onChange={(e) => {
              setLibre(e.target.value === 'dates');
              if (e.target.value !== 'dates') setTimeout(apply); // les deux dates ont quitté le formulaire
            }}
          >
            {PERIODES.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
            <option value="dates">Choisir les dates</option>
          </select>
        </label>
      )}
      {periode && libre && (
        <span className="dates2">
          <label>
            Du
            <input type="date" name="du" defaultValue={valeurs.du} max={valeurs.au} onChange={apply} />
          </label>
          <label>
            au
            <input type="date" name="au" defaultValue={valeurs.au} min={valeurs.du} onChange={apply} />
          </label>
        </span>
      )}
      {champs.map((c) => (
        <label key={c.nom}>
          <span className="vh">{c.titre}</span>
          <select name={c.nom} defaultValue={valeurs[c.nom] ?? ''} onChange={apply} data-choisi={valeurs[c.nom] ? '' : undefined}>
            {c.tous !== undefined && <option value="">{c.tous}</option>}
            {c.choix.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
      ))}
      {actif && (
        <button
          type="button"
          className="plus"
          onClick={() => {
            setLibre(false);
            form.current!.reset();
            const q = form.current!.querySelector<HTMLInputElement>('[name=q]');
            if (q) q.value = '';
            go({});
          }}
        >
          Tout effacer
        </button>
      )}
    </form>
  );
}
