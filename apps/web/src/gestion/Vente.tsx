'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reason, send } from './client';
import { hour, shortDay } from './format';
import { Rangee } from './ui';

/** Ouvre ou ferme la vente d'un événement en ligne, ou programme son ouverture. */
export function Vente({ id, open, opensAt, owner }: { id: string; open: boolean; opensAt: string | null; owner: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(open);
  const [quand, setQuand] = useState(opensAt?.slice(0, 16) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(next: boolean, date?: string) {
    const avant = on;
    setBusy(true);
    setError('');
    setOn(next);
    try {
      // Abidjan vit à l'heure UTC.
      await send(`/${owner ? 'organizer' : 'admin'}/events/${id}/sales`, 'POST', { open: next, ...(date && { opensAt: `${date}:00.000Z` }) });
      router.refresh();
    } catch (err) {
      setOn(avant);
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Rangee
      titre="Les clients peuvent-ils acheter ?"
      aide={
        on
          ? 'Oui, la vente est ouverte.'
          : opensAt
            ? `La vente s’ouvrira seule le ${shortDay(opensAt)} à ${hour(opensAt)}.`
            : 'Non, la vente est fermée. L’événement reste visible sur le site, mais personne ne peut acheter. Les billets déjà vendus restent valables.'
      }
      erreur={error}
    >
      <button type="button" className={`btn ${on ? '' : 'or'}`} disabled={busy} onClick={() => void change(!on)}>
        {on ? 'Arrêter la vente' : 'Ouvrir la vente maintenant'}
      </button>
      {!on && (
        <form
          className="ouverture"
          onSubmit={(e) => {
            e.preventDefault();
            void change(false, quand);
          }}
        >
          <label>
            Ou l’ouvrir plus tard, toute seule, le
            <input type="datetime-local" value={quand} required disabled={busy} onChange={(e) => setQuand(e.target.value)} />
          </label>
          <div className="gestes">
            <button className="btn cl" type="submit" disabled={busy || !quand}>
              Programmer l’ouverture
            </button>
            {opensAt && (
              <button className="btn cl" type="button" disabled={busy} onClick={() => void change(false)}>
                Annuler
              </button>
            )}
          </div>
        </form>
      )}
    </Rangee>
  );
}
