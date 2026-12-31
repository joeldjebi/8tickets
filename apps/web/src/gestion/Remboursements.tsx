'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import { send } from './client';
import { CAUSES, type Cause } from './types-tranches';
import { francs, METHODS, nombre, petiteDate, plural, PROVIDERS } from './format';

export interface Refund {
  id: string;
  provider: string;
  method: string;
  reference: string | null;
  amountXof: number;
  confirmedAt: string;
  refundedAt: string | null;
  refundReference: string | null;
  phone: string | null;
  email: string | null;
  eventId: string;
  event: string;
  /** Vrai : événement annulé. Faux : paiement en retard, en double ou inexact. */
  cancelled: boolean;
  /** Somme versée ; `amountXof` est ce qu'il faut rendre. */
  paidXof: number;
  /** Paiement en plusieurs fois arrêté : pourquoi. */
  plan: Cause | null;
  /** Billet revendu : l'argent va à l'ancien propriétaire. */
  resale: boolean;
  /** Remboursé par cette compagnie, et ce qu'elle doit d'abord envoyer. */
  insurer: string | null;
  missingXof: number;
}
export interface Refunds {
  list: Refund[];
  count: number;
  amountXof: number;
}

/** Les remboursements se font chez le prestataire ; ici, on les suit. `defaire` : le super admin seul. */
export function Remboursements({ refunds: r, faits, defaire }: { refunds: Refunds; faits: boolean; defaire: boolean }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [choix, setChoix] = useState<string[]>([]);
  // Une ligne déjà traitée ailleurs n'est plus dans la liste.
  const pris = r.list.filter((x) => choix.includes(x.id));
  const tous = pris.length === r.list.length;
  if (!r.list.length) return <p className="rien">{faits ? 'Aucun remboursement fait pour le moment.' : 'Aucun remboursement à faire.'}</p>;
  return (
    <>
      {!faits && (
        <form
          className="regler"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const reference = String(new FormData(form).get('reference')).trim();
            void run(async () => {
              await send('/admin/payments/refunds/done', 'POST', { ids: pris.map((x) => x.id), ...(reference && { reference }) });
              setChoix([]);
              form.reset();
              router.refresh();
            });
          }}
        >
          <p role="status">{pris.length ? `${plural(pris.length, 'client choisi', 'clients choisis')}, ${francs(pris.reduce((n, x) => n + x.amountXof, 0))}` : 'Cochez les clients que vous avez remboursés chez le prestataire.'}</p>
          <label>
            <span className="vh">Référence du remboursement, facultative</span>
            <input name="reference" maxLength={80} placeholder="Référence (facultatif)" disabled={busy} />
          </label>
          <button className="btn or" disabled={busy || !pris.length}>
            Marquer remboursé
          </button>
        </form>
      )}
      <p className="erreur" role="alert">
        {error}
      </p>
      <div className="tableau">
        <table>
          <thead>
            <tr>
              {!faits && (
                <th className="case">
                  <input type="checkbox" aria-label="Tout choisir" checked={tous} disabled={busy} onChange={() => setChoix(tous ? [] : r.list.map((x) => x.id))} />
                </th>
              )}
              <th>Client</th>
              <th className="opt">Événement</th>
              <th className="opt">Paiement</th>
              <th className="opt">{faits ? 'Remboursé le' : 'Payé le'}</th>
              <th className="n">Montant</th>
              {faits && defaire && (
                <th>
                  <span className="vh">Action</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {r.list.map((x) => {
              const nom = x.phone ?? x.email ?? 'Client inconnu';
              return (
                <tr key={x.id}>
                  {!faits && (
                    <td className="case">
                      <input type="checkbox" aria-label={`Choisir ${nom}, ${francs(x.amountXof)}`} checked={choix.includes(x.id)} disabled={busy} onChange={() => setChoix(choix.includes(x.id) ? choix.filter((i) => i !== x.id) : [...choix, x.id])} />
                    </td>
                  )}
                  <td>
                    <b>{nom}</b>
                    {x.phone && x.email && <small>{x.email}</small>}
                    <small className="mob">
                      {x.event}, {petiteDate((faits && x.refundedAt) || x.confirmedAt)}
                    </small>
                  </td>
                  <td className="opt">
                    <Link href={`/admin/evenements/${x.eventId}`}>{x.event}</Link>
                    <small>{x.insurer ? `Remboursé par ${x.insurer}` : x.resale ? 'Billet revendu' : x.plan ? `En plusieurs fois : ${CAUSES[x.plan]}` : x.cancelled ? 'Événement annulé' : 'Paiement en retard, en double ou inexact'}</small>
                  </td>
                  <td className="opt">
                    {METHODS[x.method] ?? x.method}
                    <small>
                      {PROVIDERS[x.provider] ?? x.provider}
                      {x.reference && `, ${x.reference}`}
                    </small>
                  </td>
                  <td className="opt date">
                    {petiteDate((faits && x.refundedAt) || x.confirmedAt)}
                    {faits && x.refundReference && <small>{x.refundReference}</small>}
                  </td>
                  <td className="n">
                    <b>{francs(x.amountXof)}</b>
                    {x.missingXof > 0 && <small className="erreur">L’assurance doit d’abord envoyer {francs(x.missingXof)}</small>}
                    {x.paidXof !== x.amountXof && <small>{x.resale ? `${francs(x.paidXof - x.amountXof)} de frais retirés` : `sur ${francs(x.paidXof)} versés`}</small>}
                  </td>
                  {faits && defaire && (
                    <td className="n">
                      <button type="button" className="btn cl" disabled={busy} onClick={() => run(async () => (await send(`/admin/payments/refunds/${x.id}/undo`), router.refresh()))}>
                        Remettre à faire
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {r.count > r.list.length && <p className="aide">Les {nombre(r.list.length)} premiers sur {nombre(r.count)}. Le fichier Excel les contient tous.</p>}
    </>
  );
}
