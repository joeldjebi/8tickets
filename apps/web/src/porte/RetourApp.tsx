'use client';

import { useEffect } from 'react';

/** Rouvre l'app 8Tickets. Elle retrouve seule le paiement : le lien ne transporte rien de secret. */
const APP = 'huittickets://retour';

export function RetourApp({ token }: { token: string }) {
  useEffect(() => {
    // Le paiement est vérifié même si l'app ne s'ouvre pas.
    const reference = new URLSearchParams(location.search).get('reference') ?? undefined;
    void fetch(`/api/orders/${token}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference }) }).catch(() => {});
    location.href = APP;
  }, [token]);
  return (
    <main className="accueil">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="8Tickets" width={800} height={175} />
      <h1>Retournez dans l’app</h1>
      <p>Votre billet vous y attend dès que le paiement est confirmé.</p>
      <a className="gros" href={APP}>
        Ouvrir l’app 8Tickets
      </a>
      <a href={`/commande/${token}`}>Continuer sur le site</a>
    </main>
  );
}
