'use client';

import { useState } from 'react';
import { reason } from './client';

/** Une action à la fois. `run` renvoie vrai si tout s'est bien passé ; sinon le refus du serveur est dans `error`. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
      return true;
    } catch (e) {
      setError(reason(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}
