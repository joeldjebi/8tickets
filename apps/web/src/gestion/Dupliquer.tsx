'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ManagedEvent } from '@/lib/api';
import { reason, send } from './client';
import { hour, plural, shortDay } from './format';

/** Copie un événement à une ou plusieurs autres dates. */
export function Dupliquer({ event: e, base, direct }: { event: ManagedEvent; base: string; direct: boolean }) {
  const router = useRouter();
  const vide = { date: '', doors: e.doorsAt.slice(11, 16), start: e.startsAt.slice(11, 16) };
  const [dates, setDates] = useState([vide]);
  const [faits, setFaits] = useState<{ id: string; startsAt: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (i: number, k: keyof typeof vide, v: string) => setDates(dates.map((d, j) => (i === j ? { ...d, [k]: v } : d)));
  async function copier() {
    setBusy(true);
    setError('');
    try {
      // Abidjan vit à l'heure UTC.
      const made = await send<{ id: string; startsAt: string }[]>(`/organizer/events/${e.id}/duplicate`, 'POST', { dates: dates.map((d) => ({ startsAt: `${d.date}T${d.start}:00Z`, doorsAt: `${d.date}T${d.doors}:00Z` })) });
      if (made.length === 1) return router.push(`${base}/${made[0].id}`);
      setFaits(made);
    } catch (err) {
      setError(reason(err));
    }
    setBusy(false);
  }
  if (faits)
    return (
      <section className="carte etroit">
        <h2>{plural(faits.length, 'brouillon créé', 'brouillons créés')}</h2>
        <p className="aide">Ouvrez chaque date pour la vérifier, puis {direct ? 'publiez-la' : 'envoyez-la'}.</p>
        <ul className="gardees copies">
          {faits.map((f) => (
            <li key={f.id}>
              <span>
                <b>{shortDay(f.startsAt)}</b>, {hour(f.startsAt)}
              </span>
              <Link className="btn cl" href={`${base}/${f.id}`}>
                Ouvrir
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <form
      className="carte etroit"
      onSubmit={(ev) => {
        ev.preventDefault();
        void copier();
      }}
    >
      <p className="aide chapeau">Chaque date devient un brouillon à part, avec la même affiche, la même salle, les mêmes catégories, prix, portes et places gardées pour le papier. Les ventes, les codes promo, les liens et les billets déjà imprimés ne sont pas copiés.</p>
      <ul className="invites dates">
        {dates.map((d, i) => (
          <li key={i}>
            <label>
              Date
              <input type="date" value={d.date} onChange={(x) => change(i, 'date', x.target.value)} required />
            </label>
            <label>
              Portes
              <input type="time" value={d.doors} onChange={(x) => change(i, 'doors', x.target.value)} required />
            </label>
            <label>
              Début
              <input type="time" value={d.start} onChange={(x) => change(i, 'start', x.target.value)} required />
            </label>
            <button type="button" className="oter" disabled={dates.length === 1} aria-label={`Retirer la date ${i + 1}`} onClick={() => setDates(dates.filter((_, j) => j !== i))}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="plus" disabled={dates.length >= 10} onClick={() => setDates([...dates, { ...dates.at(-1)!, date: '' }])}>
        Ajouter une date
      </button>
      <p className="erreur" role="alert">
        {error}
      </p>
      <div className="gestes">
        <button className="btn or" disabled={busy}>
          {busy ? 'Un instant…' : dates.length > 1 ? `Créer ${dates.length} brouillons` : 'Créer le brouillon'}
        </button>
      </div>
    </form>
  );
}
