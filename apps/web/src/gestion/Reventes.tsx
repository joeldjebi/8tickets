'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import './confort.css';
import { send } from './client';
import { ecrirePourcent, francs, petiteDate } from './format';
import type { EtatRevente, Revente } from './types-reventes';

const FIN: Partial<Record<EtatRevente, string>> = { refused: 'Refusée', withdrawn: 'Retirée par le client', closed: 'Terminée sans acheteur' };
const VIDE = { confirmer: 'Aucune demande à confirmer.', vente: 'Aucun billet en revente pour le moment.', vendues: 'Aucun billet revendu pour le moment.', fin: 'Rien pour le moment.' };

/** Demandes de revente : le super admin accepte ou refuse, puis suit. `agir` faux : la comptable regarde seulement. */
export function ListeReventes({ vue, liste: toutes, agir }: { vue: keyof typeof VIDE; liste: Revente[]; agir: boolean }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [refus, setRefus] = useState('');
  const compagnies = vue === 'confirmer' ? toutes.filter((r) => r.insurer) : [];
  const liste = vue === 'confirmer' ? toutes.filter((r) => !r.insurer) : toutes;
  if (!toutes.length) return <p className="rien">{VIDE[vue]}</p>;
  const repondre = (id: string, geste: 'confirm' | 'refuse', corps?: object) =>
    run(async () => {
      await send(`/admin/resales/${id}/${geste}`, 'POST', corps);
      setRefus('');
      router.refresh();
    });
  const refuser = (id: string) => (
    <form
      className="refus-revente"
      onSubmit={(e) => {
        e.preventDefault();
        void repondre(id, 'refuse', { reason: String(new FormData(e.currentTarget).get('reason')).trim() });
      }}
    >
      <label>
        <span className="vh">Motif</span>
        <input name="reason" required minLength={3} maxLength={300} placeholder="Motif, dit à celui qui vend" autoFocus disabled={busy} />
      </label>
      <button className="btn or" disabled={busy}>
        Envoyer
      </button>
      <button type="button" className="btn cl" disabled={busy} onClick={() => setRefus('')}>
        Annuler
      </button>
    </form>
  );
  const actions = agir && (vue === 'confirmer' || vue === 'vente');
  return (
    <>
      <p className="erreur" role="alert">
        {error}
      </p>
      {compagnies.map((r) => {
        const maison = r.priceXof - r.backXof - r.organizerXof;
        const part = (n: number) => ecrirePourcent(Math.round((n / r.priceXof) * 1000) / 10);
        const lignes: [string, string, number][] = [
          ['Le nouvel acheteur paie', 'Même prix, sans supplément', r.totalXof],
          ['8Tickets', part(maison), maison],
          ['Organisateur', part(r.organizerXof), r.organizerXof],
          [r.insurer!, 'Ce qui reste', r.backXof],
        ];
        return (
          <article className="remise" key={r.id}>
            <div className="tete">
              <div>
                <h3>
                  <Link href={`/admin/evenements/${r.eventId}`}>{r.event}</Link>, {r.category}, {r.place}
                </h3>
                <p className="aide">Billet déjà remboursé au client. L’ancien QR code ne marche plus.</p>
              </div>
              <span className="etat submitted">Demandé par l’assurance</span>
            </div>
            <ul className="rangs-carte">
              {lignes.map(([nom, aide, n]) => (
                <li key={nom}>
                  <span>
                    {nom}
                    <small>{aide}</small>
                  </span>
                  <b>{francs(n)}</b>
                </li>
              ))}
            </ul>
            {agir &&
              (refus === r.id ? (
                refuser(r.id)
              ) : (
                <div className="gestes">
                  <button type="button" className="btn or" disabled={busy} onClick={() => void repondre(r.id, 'confirm')}>
                    Mettre en vente
                  </button>
                  <button type="button" className="btn cl" disabled={busy} onClick={() => setRefus(r.id)}>
                    Refuser avec un motif
                  </button>
                </div>
              ))}
          </article>
        );
      })}
      {liste.length > 0 && (
        <div className="tableau">
          <table>
            <thead>
              <tr>
                <th>Billet</th>
                <th className="opt">Client</th>
                <th className="n">Prix de revente</th>
                <th className="opt n">Pour celui qui vend</th>
                <th className="opt">{vue === 'confirmer' ? 'Demandé le' : vue === 'vendues' ? 'Vendu le' : 'Depuis le'}</th>
                {actions ? (
                  <th>
                    <span className="vh">Répondre</span>
                  </th>
                ) : (
                  vue !== 'vente' && <th className="opt">{vue === 'vendues' ? 'Argent du vendeur' : 'Résultat'}</th>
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
                    <small className="mob">{r.insurer ? r.insurer : (r.phone ?? r.email)}</small>
                  </td>
                  <td className="opt">
                    {r.insurer ? r.insurer : (r.phone ?? r.email)}
                    {r.phone && r.email && <small>{r.email}</small>}
                  </td>
                  <td className="n">
                    <b>{francs(r.totalXof)}</b>
                    <small>{r.insurer ? 'Même prix, sans supplément' : `${francs(r.priceXof)} + ${francs(r.markupXof)}`}</small>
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
                        refuser(r.id)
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
                          r.insurer ? (
                            'Gardé pour l’assurance'
                          ) : r.refundedAt ? (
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
      )}
    </>
  );
}
