'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ManagedEvent, Papier, Porte, PorteEvenement } from '@/lib/api';
import { reason, send } from './client';
import { PlacesPapier } from './PlacesPapier';
import { PortesEvenement } from './PortesEvenement';

/** Portes d'un événement déjà en ligne. */
export function ReglagesPortes({ event: e, salle }: { event: ManagedEvent; salle: Porte[] }) {
  const libre = e.plan.placement === 'libre';
  const [portes, setPortes] = useState<PorteEvenement[] | null>(e.portes);
  return (
    <Volet titre="Entrées et sorties" aide="Le billet indique au client par où passer. Un changement se voit tout de suite sur les billets à l’écran, pas sur un PDF déjà imprimé." change={JSON.stringify(portes) !== JSON.stringify(e.portes)} envoyer={() => send<ManagedEvent>(`/organizer/events/${e.id}/portes`, 'POST', { portes }).then((r) => setPortes(r.portes))}>
      {(busy) => <PortesEvenement plan={libre ? undefined : e.plan} zones={e.zones} salle={salle} value={portes} onChange={setPortes} tiers={e.ticketTypes} disabled={busy} />}
    </Volet>
  );
}

/** Places que l'organisateur vend lui-même, sur papier. */
export function ReglagesPapier({ event: e }: { event: ManagedEvent }) {
  const [papier, setPapier] = useState<Papier>(e.paper);
  return (
    <Volet titre="Quelles places gardez-vous ?" aide="Vous les vendez vous-même. Elles ne seront plus en vente sur 8Tickets." change={JSON.stringify(papier) !== JSON.stringify(e.paper)} envoyer={() => send<ManagedEvent>(`/organizer/events/${e.id}/paper`, 'POST', { paper: papier }).then((r) => setPapier(r.paper))}>
      {(busy) => <PlacesPapier plan={e.plan} zones={e.zones} colors={e.ticketTypes.map((t) => t.color)} value={papier} onChange={setPapier} disabled={busy} />}
    </Volet>
  );
}

function Volet({ titre, aide, change, envoyer, children }: { titre: string; aide: string; change: boolean; envoyer: () => Promise<unknown>; children: (busy: boolean) => React.ReactNode }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fait, setFait] = useState(false);
  return (
    <form
      className="volet"
      onSubmit={(x) => {
        x.preventDefault();
        setBusy(true);
        setError('');
        envoyer()
          .then(
            () => {
              setFait(true);
              router.refresh();
            },
            (err) => setError(reason(err)),
          )
          .finally(() => setBusy(false));
      }}
    >
      <h3>{titre}</h3>
      <p className="aide">{aide}</p>
      {children(busy)}
      <div className="gestes">
        <button className="btn or" disabled={busy || !change}>
          Enregistrer
        </button>
        <span role="status">{fait && !change ? 'Enregistré.' : ''}</span>
      </div>
      <p className="erreur" role="alert">
        {error}
      </p>
    </form>
  );
}
