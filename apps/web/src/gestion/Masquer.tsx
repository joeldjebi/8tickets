'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { reason, send } from './client';

/** Un avis masqué ne compte plus et l'organisateur ne le voit plus. */
export function Masquer({ id, masque }: { id: string; masque: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState('');
  return (
    <span>
      <button
        className="btn cl"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErreur('');
          try {
            await send(`/admin/reviews/${id}/${masque ? 'show' : 'hide'}`);
            router.refresh();
          } catch (e) {
            setErreur(reason(e));
          }
          setBusy(false);
        }}
      >
        {masque ? 'Remettre' : 'Masquer'}
      </button>
      <span className="erreur" role="alert">
        {erreur}
      </span>
    </span>
  );
}
