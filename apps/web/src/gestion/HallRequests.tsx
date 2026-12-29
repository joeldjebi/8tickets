'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { VenueRequest } from '@/lib/api';
import { reason, send } from './client';

export function HallRequests({ requests }: { requests: VenueRequest[] }) {
  const router = useRouter();
  const [error, setError] = useState('');
  return (
    <section className="carte">
      <h2>Salles demandées</h2>
      {requests.map((r) => (
        <div className="reglage" key={r.id}>
          <div>
            <b>
              {r.name}, {r.commune}
            </b>
            <span>
              Par {r.organization}
              {r.note && `. ${r.note}`}
            </span>
          </div>
          <span className="gestes">
            <Link className="btn or" href={`/admin/salles/nouvelle?${new URLSearchParams({ nom: r.name, commune: r.commune, demande: r.id })}`}>
              Créer la salle
            </Link>
            <button
              className="btn cl"
              onClick={() =>
                send(`/admin/halls/requests/${r.id}/done`).then(
                  () => router.refresh(),
                  (e) => setError(reason(e)),
                )
              }
            >
              Ignorer
            </button>
          </span>
        </div>
      ))}
      <p className="erreur" role="alert">
        {error}
      </p>
    </section>
  );
}
