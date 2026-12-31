'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAction } from './action';
import './confort.css';
import { send } from './client';
import { francs, hour, nombre, petiteDate, weekday } from './format';
import type { Demande, Demandes } from './types-assurances';
import { Chiffre } from './ui';

const quand = (iso: string) => `${weekday(iso)} ${hour(iso)}`;

/** Où en est un billet remboursé, devenu celui de la compagnie. */
function Suite({ d }: { d: Demande }) {
  if (d.eventCancelled) return <span className="etat">Événement annulé, argent récupéré</span>;
  if (d.resale === 'requested') return <span className="etat submitted">Attend 8Tickets</span>;
  if (d.resale === 'listed') return <span className="etat submitted">En vente</span>;
  if (d.resale === 'sold') return <span className="etat published">Revendu, {francs(d.backXof ?? 0)} pour vous</span>;
  if (d.canResell) return null;
  return <span className="etat">{d.resale === 'closed' ? 'Pas revendu à temps' : 'Trop tard pour le revendre'}</span>;
}

function Dossier({ d, agir, busy }: { d: Demande; agir: (chemin: string, corps?: object) => Promise<boolean>; busy: boolean }) {
  const [volet, setVolet] = useState<'' | 'rembourser' | 'refuser'>('');
  return (
    <section className="carte bloc dossier">
      <div className="tete">
        <div>
          <h2>
            {d.name}, {d.event}
          </h2>
          <p className="aide">
            {d.category}, {d.place} · {d.cause}
          </p>
        </div>
        <span className={`etat ${d.late ? 'rejected' : 'submitted'}`}>{d.late ? 'En retard' : `À répondre avant ${quand(d.dueAt)}`}</span>
      </div>
      {d.note && <blockquote>{d.note}</blockquote>}
      <div className="piece">
        <span>
          <b>{d.fileType === 'application/pdf' ? 'Justificatif, en PDF' : 'Justificatif, en photo'}</b>
          <small>Effacé tout seul après le dossier</small>
        </span>
        {d.hasFile && (
          <a className="btn cl" href={`/api/insurer/claims/${d.id}/proof`} target="_blank" rel="noopener noreferrer">
            Ouvrir
          </a>
        )}
      </div>
      <p className="aide">
        Demandé le {petiteDate(d.askedAt)} par {d.phone ?? d.email}. L’événement a lieu le {petiteDate(d.startsAt)}.
      </p>
      {volet === 'refuser' ? (
        <form
          className="versement"
          onSubmit={(e) => {
            e.preventDefault();
            void agir(`${d.id}/refuse`, { reason: String(new FormData(e.currentTarget).get('reason')) });
          }}
        >
          <label className="tout">
            Pourquoi refusez-vous ? Le client lira ce motif.
            <input name="reason" required minLength={3} maxLength={300} autoFocus disabled={busy} />
          </label>
          <div className="gestes tout">
            <button className="btn or" disabled={busy}>
              Refuser la demande
            </button>
            <button type="button" className="btn cl" disabled={busy} onClick={() => setVolet('')}>
              Annuler
            </button>
          </div>
        </form>
      ) : volet === 'rembourser' ? (
        <>
          <p className="avis">Le client récupère {francs(d.priceXof)} et son billet ne marche plus. Vous ne pourrez pas revenir en arrière.</p>
          <div className="gestes">
            <button type="button" className="btn or" disabled={busy} onClick={() => void agir(`${d.id}/accept`)}>
              Oui, rembourser {francs(d.priceXof)}
            </button>
            <button type="button" className="btn cl" disabled={busy} onClick={() => setVolet('')}>
              Annuler
            </button>
          </div>
        </>
      ) : (
        <div className="gestes">
          <button type="button" className="btn or" onClick={() => setVolet('rembourser')}>
            Rembourser {francs(d.priceXof)}
          </button>
          <button type="button" className="btn cl" onClick={() => setVolet('refuser')}>
            Refuser avec un motif
          </button>
        </div>
      )}
    </section>
  );
}

export function DemandesAssurance({ initial, recupere }: { initial: Demandes; recupere: number }) {
  const [d, setD] = useState(initial);
  const { busy, error, run } = useAction();
  const router = useRouter();
  const agir = (chemin: string, corps?: object) =>
    run(async () => {
      setD(await send<Demandes>(`/insurer/claims/${chemin}`, 'POST', corps));
      // Le nombre dans le menu suit.
      router.refresh();
    });
  const attente = d.list.filter((x) => x.status === 'sent');
  const rendus = d.list.filter((x) => x.status === 'accepted');
  const autres = d.list.filter((x) => x.status === 'refused' || x.status === 'closed');
  return (
    <>
      <div className="chiffres trois">
        <Chiffre nom="À traiter" valeur={nombre(d.totals.open)} note={d.totals.late ? `Dont ${nombre(d.totals.late)} en retard` : undefined} />
        <Chiffre nom="Remboursé ce mois" valeur={francs(d.totals.monthXof)} />
        <Chiffre nom="Récupéré en revente" valeur={francs(recupere)} />
      </div>
      <p className="erreur" role="alert">
        {error}
      </p>
      {attente.map((x) => (
        <Dossier key={x.id} d={x} agir={agir} busy={busy} />
      ))}
      {!attente.length && <p className="rien">Aucune demande à traiter.</p>}
      {rendus.length > 0 && (
        <section className="carte bloc">
          <h2>Billets remboursés</h2>
          <p className="aide">Ils sont à vous. Vous pouvez les remettre en vente au même prix.</p>
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Billet</th>
                  <th className="n opt">Remboursé</th>
                  <th>
                    <span className="vh">Remise en vente</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rendus.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <b>{x.event}</b>
                      <small>
                        {x.category}, {x.place}
                      </small>
                      <small className="mob">{francs(x.priceXof)}</small>
                      <small>{x.refundedAt ? `Client remboursé le ${petiteDate(x.refundedAt)}` : 'Le client attend son argent'}</small>
                    </td>
                    <td className="n opt">{francs(x.priceXof)}</td>
                    <td className="n">
                      <span className="reponses">
                        <Suite d={x} />
                        {x.canResell && (
                          <button type="button" className="btn or" disabled={busy} onClick={() => void agir(`${x.id}/resell`)}>
                            Remettre en vente
                          </button>
                        )}
                        {(x.resale === 'requested' || x.resale === 'listed') && !x.eventCancelled && (
                          <button type="button" className="btn cl" disabled={busy} onClick={() => void agir(`${x.id}/resell/stop`)}>
                            Retirer
                          </button>
                        )}
                      </span>
                      {x.canResell && <small>{x.resale === 'refused' ? `Refusé par 8Tickets : ${x.resaleReason}` : `${francs(x.wouldXof)} pour vous s’il est revendu`}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {autres.length > 0 && (
        <section className="carte bloc">
          <h2>Demandes refusées ou arrêtées</h2>
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Demande</th>
                  <th className="opt">Cas</th>
                  <th>Résultat</th>
                </tr>
              </thead>
              <tbody>
                {autres.map((x) => (
                  <tr key={x.id}>
                    <td>
                      <b>{x.name}</b>
                      <small>
                        {x.event}, {x.place}
                      </small>
                    </td>
                    <td className="opt">{x.cause}</td>
                    <td>
                      {x.status === 'refused' ? 'Refusée' : 'Arrêtée'} le {petiteDate(x.changedAt)}
                      {x.reason && <small>{x.reason}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
