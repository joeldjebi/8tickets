'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reason, send } from './client';
import { Rangee } from './ui';

/** Met l'événement en tête de l'agenda de l'app. */
export function Une({ id, featured }: { id: string; featured: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(featured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(next: boolean) {
    setBusy(true);
    setError('');
    setOn(next);
    try {
      await send(`/admin/events/${id}/featured`, 'POST', { featured: next });
      router.refresh();
    } catch (err) {
      setOn(!next);
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Rangee
      titre="À la une de l’app"
      aide={`${on ? 'Cet événement peut s’afficher en grand, en haut de l’agenda de l’app.' : 'Mettez-le en grand, en haut de l’agenda de l’app.'} Vous pouvez en choisir plusieurs : l’app en montre un seul à la fois, au hasard. Sans choix, elle met en avant la prochaine vente ouverte.`}
      erreur={error}
    >
      <label className="bascule">
        <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
        <span>{on ? 'À la une' : 'Pas à la une'}</span>
      </label>
    </Rangee>
  );
}
