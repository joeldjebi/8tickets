'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ManagedEvent } from '@/lib/api';
import { reason, send } from './client';

/** `retrait` : seulement le bouton qui retire du site un événement en ligne, sur sa propre page. */
export function Actions({ event: e, owner, lecture, retrait = false, children }: { event: ManagedEvent; owner: boolean; lecture?: boolean; retrait?: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  const [prevenir, setPrevenir] = useState(true);
  const [refusing, setRefusing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const online = e.status === 'published';
  const valide = !owner && !lecture;

  async function act(path: string, body?: unknown) {
    setBusy(true);
    setError('');
    try {
      await send(path, 'POST', body);
      setRefusing(false);
      router.refresh();
    } catch (err) {
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="actions">
      {refusing ? (
        <form
          className="refus"
          onSubmit={(ev) => {
            ev.preventDefault();
            void act(`/admin/events/${e.id}/reject`, { reason: new FormData(ev.currentTarget).get('reason') });
          }}
        >
          <label>
            Ce que l’organisateur doit corriger
            <textarea name="reason" required minLength={5} maxLength={500} autoFocus />
          </label>
          <div className="gestes">
            <button className="btn or" disabled={busy}>
              {online ? 'Retirer du site' : 'Refuser'}
            </button>
            <button type="button" className="btn cl" onClick={() => setRefusing(false)}>
              Annuler
            </button>
          </div>
        </form>
      ) : (
        <div className="gestes">
          {valide && e.status === 'submitted' && (
            <button className="btn or" disabled={busy} onClick={() => act(`/admin/events/${e.id}/publish`, { notify: prevenir })}>
              Publier
            </button>
          )}
          {!retrait && (online || e.status === 'cancelled') && (
            <a className="btn cl" href={`/evenement/${e.slug}`}>
              Voir sur le site
            </a>
          )}
          {valide && (retrait ? online : e.status === 'submitted') && (
            <button className="btn cl" disabled={busy} onClick={() => setRefusing(true)}>
              {online ? 'Retirer du site' : 'Refuser'}
            </button>
          )}
          {owner && (retrait ? online : e.status === 'submitted') && (
            <button className="btn cl" disabled={busy} onClick={() => (!online || confirm('Retirer l’événement du site ? Les clients ne le verront plus tant que vous ne l’aurez pas remis en ligne.')) && void act(`/organizer/events/${e.id}/withdraw`)}>
              {online ? 'Retirer du site et modifier' : 'Annuler l’envoi et modifier'}
            </button>
          )}
          {children}
        </div>
      )}
      {valide && !retrait && !refusing && e.status === 'submitted' && !e.announcedAt && (
        <label className="bascule">
          <input type="checkbox" role="switch" checked={prevenir} disabled={busy} onChange={(ev) => setPrevenir(ev.target.checked)} />
          <span>Annoncer dans l’app</span>
        </label>
      )}
      <p className="erreur" role="alert">
        {error}
      </p>
    </div>
  );
}
