'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reason, send } from './client';
import { Rangee } from './ui';

/** E-mail de l'acheteur : suit le réglage général, ou fait exception pour cet événement. */
export function EmailClient({ id, required, general }: { id: string; required: boolean | null; general: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(required);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(next: boolean | null) {
    const avant = value;
    setBusy(true);
    setError('');
    setValue(next);
    try {
      await send(`/admin/events/${id}/email`, 'POST', { required: next });
      router.refresh();
    } catch (err) {
      setValue(avant);
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Rangee
      titre="E-mail du client"
      aide={(value ?? general) ? 'Chaque client reçoit ses billets par e-mail et peut les retrouver.' : 'Un client qui n’a pas donné son e-mail ne pourra pas retrouver ses billets seul.'}
      erreur={error}
    >
      <label>
        <span className="vh">E-mail à l’achat</span>
        <select value={String(value)} disabled={busy} onChange={(e) => void change(e.target.value === 'null' ? null : e.target.value === 'true')}>
          <option value="null">Réglage général ({general ? 'obligatoire' : 'facultatif'})</option>
          <option value="true">Obligatoire pour cet événement</option>
          <option value="false">Facultatif pour cet événement</option>
        </select>
      </label>
    </Rangee>
  );
}
