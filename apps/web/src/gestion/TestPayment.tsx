'use client';

import { useState } from 'react';
import { reason, send } from './client';
import { francs } from './format';

/** Fausse page de paiement du simulateur, pour essayer l'achat sans argent. */
export function TestPayment({ reference, amount }: { reference: string; amount: number }) {
  const [error, setError] = useState('');
  async function finish(status: 'success' | 'failed') {
    try {
      const { url } = await send<{ url: string }>(`/payments/simulator/${encodeURIComponent(reference)}`, 'POST', { status });
      window.location.assign(url);
    } catch (e) {
      setError(reason(e));
    }
  }
  return (
    <main className="page">
      <div className="tete">
        <div>
          <h1>Paiement de test</h1>
          <p>{francs(amount)}. Aucun argent ne circule.</p>
        </div>
      </div>
      <div className="gestes">
        <button className="btn or" onClick={() => finish('success')}>
          Paiement réussi
        </button>
        <button className="btn cl" onClick={() => finish('failed')}>
          Paiement échoué
        </button>
      </div>
      <p className="erreur" role="alert">
        {error}
      </p>
    </main>
  );
}
