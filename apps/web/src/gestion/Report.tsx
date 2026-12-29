'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ManagedEvent } from '@/lib/api';
import { reason, send } from './client';
import { hour, plural, shortDay } from './format';
import { Rangee } from './ui';

/** Reporte un événement en ligne ou change son lieu, sans toucher aux billets vendus. */
export function Report({ event: e }: { event: ManagedEvent }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fait, setFait] = useState('');
  const libre = e.plan.placement === 'libre';

  async function deplacer(f: FormData) {
    const v = (k: string) => String(f.get(k) ?? '').trim();
    // Abidjan vit à l'heure UTC.
    const le = (h: string) => `${v('date')}T${v(h)}:00.000Z`;
    const lieu = libre ? { name: v('lieu'), commune: v('commune') } : null;
    const ailleurs = lieu && (lieu.name !== e.venueName || lieu.commune !== e.commune);
    if (!ailleurs && Date.parse(le('start')) === Date.parse(e.startsAt) && Date.parse(le('doors')) === Date.parse(e.doorsAt)) return setError('Rien n’a changé.');
    const suite = e.sold ? `${plural(e.sold, 'billet vendu reste valable', 'billets vendus restent valables')}. Les acheteurs qui ont l’app seront prévenus. ` : '';
    if (!confirm(`${e.title} : ${shortDay(le('start'))} à ${hour(le('start'))}, ${lieu ? `${lieu.name}, ${lieu.commune}` : e.venueName}. ${suite}Confirmer ?`)) return;
    setBusy(true);
    setError('');
    try {
      await send(`/admin/events/${e.id}/move`, 'POST', { startsAt: le('start'), doorsAt: le('doors'), ...(ailleurs && { place: lieu }) });
      setOuvert(false);
      setFait('C’est enregistré. Le site et les billets sont à jour.');
      router.refresh();
    } catch (err) {
      setError(reason(err));
    }
    setBusy(false);
  }

  return (
    <Rangee
      titre="Date et lieu"
      aide={fait || 'Les billets vendus restent valables. Les acheteurs qui ont l’app et acceptent les notifications sont prévenus ; pour les autres, la liste est dans le suivi des ventes.'}
      erreur={error}
    >
      {!ouvert ? (
        <button
          type="button"
          className="btn cl"
          onClick={() => {
            setFait('');
            setError('');
            setOuvert(true);
          }}
        >
          Reporter ou changer de lieu
        </button>
      ) : (
        <form
          className="ouverture"
          onSubmit={(x) => {
            x.preventDefault();
            void deplacer(new FormData(x.currentTarget));
          }}
        >
          <label>
            Nouvelle date
            <input name="date" type="date" defaultValue={e.startsAt.slice(0, 10)} required disabled={busy} />
          </label>
          <label>
            Ouverture des portes
            <input name="doors" type="time" defaultValue={e.doorsAt.slice(11, 16)} required disabled={busy} />
          </label>
          <label>
            Début
            <input name="start" type="time" defaultValue={e.startsAt.slice(11, 16)} required disabled={busy} />
          </label>
          {libre ? (
            <>
              <label>
                Lieu
                <input name="lieu" defaultValue={e.venueName} required minLength={2} maxLength={80} disabled={busy} />
              </label>
              <label>
                Commune ou ville
                <input name="commune" defaultValue={e.commune} required minLength={2} maxLength={60} disabled={busy} />
              </label>
            </>
          ) : (
            <p className="aide">Les places sont numérotées : la salle ne peut pas changer, seulement la date et l’heure.</p>
          )}
          <div className="gestes">
            <button className="btn or" type="submit" disabled={busy}>
              Enregistrer
            </button>
            <button className="btn cl" type="button" disabled={busy} onClick={() => setOuvert(false)}>
              Annuler
            </button>
          </div>
        </form>
      )}
    </Rangee>
  );
}
