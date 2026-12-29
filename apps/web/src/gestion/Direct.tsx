'use client';

import { useEffect, useState } from 'react';
import { reason, send } from './client';
import './confort.css';
import { hour, nombre, plural } from './format';
import { Chiffre, Remplissage } from './ui';

export interface Vivant {
  now: string;
  event: { title: string; venueName: string; doorsAt: string; startsAt: string };
  total: number;
  entered: number;
  refused: number;
  /** Entrées des dix dernières minutes. */
  recent: number;
  categories: { name: string; total: number; entered: number }[];
  gates: { id: string; name: string; closed: boolean; lastSeenAt: string | null; entered: number; recent: number; refused: number }[];
  reasons: { reason: string; count: number }[];
  rhythm: { at: string; entered: number }[];
  last: { id: string; at: string; gate: string; status: string; place: string | null; category: string | null; desk: boolean }[];
}
const RAISONS: Record<string, [string, string]> = {
  used: ['Déjà utilisé', 'Ce billet était déjà entré.'],
  unknown: ['Billet inconnu', 'Ce QR code n’est pas un billet payé.'],
  other: ['Autre événement', 'Un vrai billet, mais pas pour ce soir.'],
  stale: ['QR code périmé', 'Une capture d’écran ou une photo du billet.'],
  moved: ['Billet changé de téléphone', 'Il est maintenant à une autre personne, ou sur un autre téléphone.'],
  copy: ['Ancien QR code', 'Un PDF ou un papier, alors que le billet est renforcé.'],
};
const PAS = 5000;
const minuscule = (t: string) => t[0].toLowerCase() + t.slice(1);
const secondes = (iso: string) => iso.slice(11, 19);

/** Entrées et refus pendant l'événement. Se met à jour seul, et s'arrête quand l'onglet est caché. */
export function Direct({ chemin, initial }: { chemin: string; initial: Vivant }) {
  const [v, setV] = useState(initial);
  const [erreur, setErreur] = useState('');

  useEffect(() => {
    let fini = false;
    let suite: ReturnType<typeof setTimeout> | undefined;
    // La lecture suivante part après la réponse : un serveur lent n'est jamais noyé.
    const lire = async () => {
      clearTimeout(suite);
      try {
        const x = await send<Vivant>(chemin, 'GET');
        if (fini) return;
        setV(x);
        setErreur('');
      } catch (e) {
        if (fini) return;
        setErreur(reason(e));
      }
      clearTimeout(suite);
      if (!document.hidden) suite = setTimeout(lire, PAS);
    };
    const visible = () => {
      clearTimeout(suite);
      if (!document.hidden) void lire();
    };
    suite = setTimeout(lire, PAS);
    document.addEventListener('visibilitychange', visible);
    return () => {
      fini = true;
      clearTimeout(suite);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [chemin]);

  const part = v.total ? Math.round((v.entered / v.total) * 100) : 0;
  const haut = Math.max(...v.rhythm.map((r) => r.entered), 1);
  const refus = Math.max(...v.reasons.map((r) => r.count), 1);
  const vu = (iso: string | null) => {
    if (!iso) return 'Pas encore ouverte';
    const min = Math.floor((Date.parse(v.now) - Date.parse(iso)) / 60_000);
    return min < 2 ? 'Connectée' : min < 60 ? `Vue il y a ${min} min` : 'Hors ligne';
  };
  return (
    <div className="direct">
      <p className={`vivant ${erreur ? 'non' : ''}`} role="status">
        {erreur ? `${erreur} Derniers chiffres : ${secondes(v.now)}.` : `En direct, mis à jour à ${secondes(v.now)}`}
      </p>
      <div className="chiffres">
        <div className="chiffre grand">
          <span>Personnes entrées</span>
          <b>{nombre(v.entered)}</b>
          <small>
            sur {nombre(v.total)} billets, {part} %
          </small>
          <i className="jauge" style={{ '--p': `${part}%` } as React.CSSProperties} />
        </div>
        <Chiffre icone="historique" nom="Encore attendues" valeur={nombre(v.total - v.entered)} />
        <Chiffre icone="graphique" nom="Rythme" valeur={nombre(v.recent)} note="en 10 minutes" />
        <Chiffre icone="fermer" nom="Refus" valeur={nombre(v.refused)} />
      </div>
      <section className="carte bloc">
        <h2>Porte par porte</h2>
        {v.gates.length ? (
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Porte</th>
                  <th className="opt">État</th>
                  <th className="n">Entrées</th>
                  <th className="n opt">En 10 min</th>
                  <th className="n">Refus</th>
                </tr>
              </thead>
              <tbody>
                {v.gates.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <b>{g.name}</b>
                      <small className="mob">
                        {g.closed ? 'Accès coupé' : vu(g.lastSeenAt)}, {g.recent} en 10 min
                      </small>
                    </td>
                    <td className="opt">{g.closed ? 'Accès coupé' : vu(g.lastSeenAt)}</td>
                    <td className="n">
                      <b>{nombre(g.entered)}</b>
                    </td>
                    <td className="n opt">{nombre(g.recent)}</td>
                    <td className="n">{nombre(g.refused)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rien">Aucun agent. Ajoutez-les avec « Ajouter les agents », sur la page de l’événement.</p>
        )}
      </section>
      <div className="paire">
        <section className="carte bloc">
          <h2>Pourquoi des billets sont refusés</h2>
          {v.reasons.length ? (
            <ul className="repartition">
              {v.reasons.map((r) => (
                <li key={r.reason}>
                  <span className="nom">{RAISONS[r.reason]?.[0] ?? r.reason}</span>
                  <b>{nombre(r.count)}</b>
                  <i className="barre-h" style={{ '--p': `${(r.count / refus) * 100}%` } as React.CSSProperties} />
                  <small>{RAISONS[r.reason]?.[1]}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rien">Aucun refus.</p>
          )}
        </section>
        <section className="carte bloc">
          <h2>Derniers passages</h2>
          {v.last.length ? (
            <ul className="fil">
              {v.last.map((x) => (
                <li key={x.id} className={x.status === 'ok' ? '' : x.status === 'undone' ? 'neutre' : 'non'}>
                  <time dateTime={x.at}>{secondes(x.at)}</time>
                  <b>{x.status === 'ok' ? (x.desk ? 'Entrée au guichet' : 'Entrée') : x.status === 'undone' ? 'Entrée annulée' : `Refus : ${minuscule(RAISONS[x.status]?.[0] ?? x.status)}`}</b>
                  <small>{[x.gate, x.place, x.category].filter(Boolean).join(' · ')}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rien">Personne n’est encore passé.</p>
          )}
        </section>
        <section className="carte bloc">
          <h2>Entrées, toutes les 5 minutes</h2>
          <div className="rythme" role="img" aria-label={`Entrées des deux dernières heures, ${haut} au plus en 5 minutes`}>
            {v.rhythm.map((r) => (
              <i key={r.at} title={`${hour(r.at)} : ${plural(r.entered, 'entrée', 'entrées')}`} style={{ '--p': `${(r.entered / haut) * 100}%` } as React.CSSProperties} />
            ))}
          </div>
          <p className="reperes">
            <span>{hour(v.rhythm[0].at)}</span>
            <span>{v.entered ? `${plural(haut, 'entrée', 'entrées')} au plus haut` : ''}</span>
            <span>{hour(v.rhythm.at(-1)!.at)}</span>
          </p>
        </section>
        <section className="carte bloc">
          <h2>Par catégorie</h2>
          {v.categories.length ? (
            <ul className="suite">
              {v.categories.map((c) => (
                <li key={c.name}>
                  <b>{c.name}</b>
                  <Remplissage sold={c.entered} room={c.total} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="rien">Aucun billet vendu.</p>
          )}
        </section>
      </div>
    </div>
  );
}
