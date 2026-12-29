'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reason, send } from './client';
import { Rangee } from './ui';

/**
 * Le super admin dit si les organisateurs peuvent faire des réductions.
 * Sans `id`, c'est le réglage général ; avec `id`, celui d'un événement (`null` : il suit le général).
 */
export function Reductions({ id, value, general = true }: { id?: string; value: boolean | null; general?: boolean }) {
  const router = useRouter();
  const [saved, setSaved] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(allowed: boolean | null) {
    const avant = saved;
    setBusy(true);
    setError('');
    setSaved(allowed);
    try {
      await send(id ? `/admin/events/${id}/promos` : '/admin/promos', 'PUT', { allowed });
      router.refresh();
    } catch (err) {
      setSaved(avant);
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }
  const oui = saved ?? general;
  const effet = oui ? 'L’organisateur peut créer des codes de réduction. La remise est retirée de ses ventes, et votre commission se calcule sur le prix payé.' : 'L’organisateur ne peut pas en créer, et les codes déjà donnés ne marchent plus. Les achats déjà faits ne changent pas.';
  if (id)
    return (
      <Rangee titre="Réductions" aide={effet} erreur={error}>
        <label>
          <span className="vh">Réductions sur cet événement</span>
          <select value={String(saved)} disabled={busy} onChange={(e) => void change(e.target.value === 'null' ? null : e.target.value === 'true')}>
            <option value="null">Réglage général ({general ? 'autorisées' : 'interdites'})</option>
            <option value="true">Autorisées pour cet événement</option>
            <option value="false">Interdites pour cet événement</option>
          </select>
        </label>
      </Rangee>
    );
  return (
    <section className="reglages">
      <header>
        <h2>Réductions</h2>
        <p>Les promotions faites par les organisateurs.</p>
      </header>
      <div>
        <div className="reglage">
          <div>
            <b>Codes de réduction</b>
            <p className="aide">{effet} Vous pouvez faire une exception pour un événement, sur sa page, avec « Commission et plafond ».</p>
            <p className="erreur" role="alert">
              {error}
            </p>
          </div>
          <label className="bascule">
            <input type="checkbox" role="switch" aria-label="Autoriser les réductions" checked={oui} disabled={busy} onChange={(e) => void change(e.target.checked)} />
            <span>{oui ? 'Autorisées' : 'Interdites'}</span>
          </label>
        </div>
      </div>
    </section>
  );
}
