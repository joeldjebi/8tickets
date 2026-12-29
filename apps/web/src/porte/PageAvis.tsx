'use client';

import { useState } from 'react';
import './avis.css';

export interface Avis {
  event: string;
  state: 'soon' | 'open' | 'closed' | 'absent';
  from: string;
  until: string;
  review: { rating: number; comment: string | null; updatedAt: string } | null;
}
const MOTS = ['', 'Décevant', 'Moyen', 'Bien', 'Très bien', 'Inoubliable'];
const quand = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Africa/Abidjan' });

/** L'avis de celui qui a ce billet : une note, un mot, à changer tant que c'est ouvert. */
export function PageAvis({ token, initial }: { token: string; initial: Avis }) {
  const [a, setA] = useState(initial);
  const [note, setNote] = useState(initial.review?.rating ?? 0);
  const [erreur, setErreur] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [fait, setFait] = useState(false);

  async function envoyer(comment: string) {
    if (!note) return setErreur('Choisissez une note de 1 à 5 étoiles.');
    setOccupe(true);
    setErreur('');
    try {
      const res = await fetch(`/api/orders/${token}/review`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rating: note, comment }) });
      const j = await res.json().catch(() => null);
      if (!res.ok) setErreur((Array.isArray(j?.message) ? j.message[0] : j?.message) ?? 'Un problème est survenu. Réessayez.');
      else {
        setA(j);
        setFait(true);
      }
    } catch {
      setErreur('Pas de réseau. Réessayez dans un instant.');
    }
    setOccupe(false);
  }

  return (
    <main className="avis">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nom.png" alt="8Tickets" width={1400} height={362} />
      <section>
        {fait ? (
          <>
            <h1>Merci !</h1>
            <p>Votre avis sur {a.event} est enregistré. Vous pouvez le changer jusqu’au {quand(a.until)}.</p>
            <button className="gros rouge" onClick={() => setFait(false)}>
              Changer mon avis
            </button>
          </>
        ) : a.state === 'open' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void envoyer(String(new FormData(e.currentTarget).get('mot') ?? ''));
            }}
          >
            <h1>Comment était {a.event} ?</h1>
            <fieldset>
              <legend>Votre note</legend>
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className={n <= note ? 'oui' : ''}>
                  <input type="radio" name="note" value={n} checked={note === n} onChange={() => setNote(n)} aria-label={`${n} ${n > 1 ? 'étoiles' : 'étoile'}, ${MOTS[n]}`} />
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z" />
                  </svg>
                </label>
              ))}
            </fieldset>
            <p className="mot" aria-live="polite">
              {MOTS[note]}
            </p>
            <label className="texte">
              Un mot de plus (facultatif)
              <textarea name="mot" maxLength={1000} defaultValue={a.review?.comment ?? ''} />
            </label>
            <p role="alert">{erreur}</p>
            <button className="gros rouge" disabled={occupe}>
              {a.review ? 'Changer mon avis' : 'Envoyer mon avis'}
            </button>
            <p className="note">L’organisateur lit votre avis sans voir votre nom ni votre adresse.</p>
          </form>
        ) : (
          <>
            <h1>{a.event}</h1>
            <p>{a.state === 'soon' ? 'Vous pourrez donner votre avis après l’événement.' : a.state === 'closed' ? 'Il est trop tard pour donner ou changer cet avis.' : 'Seules les personnes venues peuvent donner leur avis.'}</p>
            {a.review && (
              <p>
                <b>Votre note : {a.review.rating} sur 5.</b> {a.review.comment}
              </p>
            )}
          </>
        )}
      </section>
      {/* Rechargement complet voulu : le site public a ses propres styles. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/">Voir les prochains événements</a>
    </main>
  );
}
