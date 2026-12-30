'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import './confort.css';
import { send } from './client';
import { francs, petiteDate } from './format';
import type { EtatRevente, Revente } from './types-reventes';

const FIN: Partial<Record<EtatRevente, string>> = { refused: 'Refusée', withdrawn: 'Retirée par le client', closed: 'Terminée sans acheteur' };
const VIDE = { confirmer: 'Aucune demande à confirmer.', vente: 'Aucun billet en revente pour le moment.', vendues: 'Aucun billet revendu pour le moment.', fin: 'Rien pour le moment.' };

/** Demandes de revente : le super admin accepte ou refuse, puis suit. `agir` faux : la comptable regarde seulement. */
export function ListeReventes({ vue, liste, agir }: { vue: keyof typeof VIDE; liste: Revente[]; agir: boolean }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [refus, setRefus] = useState('');
  if (!liste.length) return <p className="rien">{VIDE[vue]}</p>;
  const repondre = (id: string, geste: 'confirm' | 'refuse', corps?: object) =>
    run(async () => {
      await send(`/admin/resales/${id}/${geste}`, 'POST', corps);
      setRefus('');
      router.refresh();
    });
  const actions = agir && (vue === 'confirmer' || vue === 'vente');
  return (
    <>
      <p className="erreur" role="alert">
        {error}
      </p>
      <div className="tableau">
        <table>
          <thead>
            <tr>
              <th>Billet</th>
              <th className="opt">Client</th>
              <th className="n">Prix de revente</th>
              <th className="opt n">Pour le client</th>
              <th className="opt">{vue === 'confirmer' ? 'Demandé le' : vue === 'vendues' ? 'Vendu le' : 'Depuis le'}</th>
              {actions ? (
                <th>
                  <span className="vh">Répondre</span>
                </th>
              ) : (
                vue !== 'vente' && <th className="opt">{vue === 'vendues' ? 'Argent du client' : 'Résultat'}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {liste.map((r) => (
              <tr key={r.id}>
                <td>
                  <Link href={`/admin/evenements/${r.eventId}`}>{r.event}</Link>
                  <small>
                    {r.category}, {r.place}
                  </small>
                  <small>Le {petiteDate(r.startsAt)}</small>
                  <small className="mob">{r.phone ?? r.email}</small>
                </td>
                <td className="opt">
                  {r.phone ?? r.email}
                  {r.phone && r.email && <small>{r.email}</small>}
                </td>
                <td className="n">
                  <b>{francs(r.totalXof)}</b>
                  <small>
                    {francs(r.priceXof)} + {francs(r.markupXof)}
                  </small>
                </td>
                <td className="opt n">
                  {francs(r.backXof)}
                  {r.feeXof > 0 && <small>{francs(r.feeXof)} de frais retirés</small>}
                </td>
                <td className="opt date">{petiteDate(vue === 'confirmer' ? r.askedAt : r.changedAt)}</td>
                {actions ? (
                  <td className="n">
                    {r.buying ? (
                      <span className="aide">En cours d’achat</span>
                    ) : refus === r.id ? (
                      <form
                        className="refus-revente"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void repondre(r.id, 'refuse', { reason: String(new FormData(e.currentTarget).get('reason')).trim() });
                        }}
                      >
                        <label>
                          <span className="vh">Motif, dit au client</span>
                          <input name="reason" required minLength={3} maxLength={300} placeholder="Motif, dit au client" autoFocus disabled={busy} />
                        </label>
                        <button className="btn or" disabled={busy}>
                          Envoyer
                        </button>
                        <button type="button" className="btn cl" disabled={busy} onClick={() => setRefus('')}>
                          Annuler
                        </button>
                      </form>
                    ) : (
                      <span className="reponses">
                        {vue === 'confirmer' && (
                          <button type="button" className="btn or" disabled={busy} onClick={() => void repondre(r.id, 'confirm')}>
                            Confirmer
                          </button>
                        )}
                        <button type="button" className="btn cl" disabled={busy} onClick={() => setRefus(r.id)}>
                          {vue === 'confirmer' ? 'Refuser' : 'Retirer de la vente'}
                        </button>
                      </span>
                    )}
                  </td>
                ) : (
                  vue !== 'vente' && (
                    <td className="opt">
                      {vue === 'vendues' ? (
                        r.refundedAt ? (
                          `Envoyé le ${petiteDate(r.refundedAt)}`
                        ) : r.backXof ? (
                          <Link href="/admin/remboursements">À envoyer</Link>
                        ) : (
                          'Rien à envoyer'
                        )
                      ) : (
                        <>
                          {FIN[r.status]}
                          {r.reason && <small>{r.reason}</small>}
                        </>
                      )}
                    </td>
                  )
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
