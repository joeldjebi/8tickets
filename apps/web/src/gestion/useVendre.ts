'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { reason, send } from './client';

/** Lit un écran de vente, puis le remplace par la réponse de chaque geste. */
export function useVendre<T>(url: string) {
  const router = useRouter();
  const [data, setData] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let fini = false;
    send<T>(url, 'GET').then(
      (x) => !fini && setData(x),
      (e) => !fini && setError(reason(e)),
    );
    return () => {
      fini = true;
    };
  }, [url]);
  /** Vrai si le geste a réussi. */
  async function agir(path: string, method = 'POST', body?: unknown) {
    setBusy(true);
    setError('');
    try {
      setData(await send<T>(path, method, body));
      // Les compteurs du haut de la page viennent du serveur.
      router.refresh();
      return true;
    } catch (e) {
      setError(reason(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { data, busy, error, setError, agir };
}
