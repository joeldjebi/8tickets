import Link from 'next/link';
import { francs, petiteDate, plural } from './format';
import { CAUSES, MODES, type Suivi, type Versement } from './types-tranches';
import { Chiffre } from './ui';

const etat = (x: Versement) => (
  <>
    <span className={`etat ${x.status === 'paid' ? 'published' : x.closedAs ? 'cancelled' : 'submitted'}`}>{x.status === 'paid' ? 'Billet remis' : x.closedAs ? 'Arrêté' : 'En cours'}</span>
    {x.closedAs ? <small>{CAUSES[x.closedAs]}</small> : x.postponed && x.status === 'plan' && <small>événement reporté, attend sa réponse</small>}
  </>
);

/** Où en est chaque client. `evenements` : adresse des fiches, pour la vue de tous les événements. */
export function SuiviTranches({ suivi: { totals: t, list }, evenements }: { suivi: Suivi; evenements?: string }) {
  if (!list.length) return <p className="rien">Personne ne paie en plusieurs fois pour le moment.</p>;
  const argent = t.heldXof !== undefined;
  return (
    <>
      <div className="chiffres">
        <Chiffre nom="En cours" valeur={String(t.running)} note={`${plural(t.finished, 'terminé', 'terminés')}, ${plural(t.stopped, 'arrêté', 'arrêtés')}`} />
        {argent && <Chiffre nom="Déjà versé" valeur={francs(t.heldXof!)} note="Gardé par 8Tickets jusqu’au billet" />}
        {argent && <Chiffre nom="Reste à venir" valeur={francs(t.leftXof!)} note="Si tous finissent de payer" />}
      </div>
      <div className="tableau">
        <table>
          <thead>
            <tr>
              <th>Client</th>
              {evenements && <th className="opt">Événement</th>}
              <th className="opt">Places</th>
              {argent && <th>Versé</th>}
              <th className="opt">Date limite</th>
              <th className="opt">État</th>
            </tr>
          </thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.id}>
                <td>
                  <b>{x.phone ?? x.email ?? 'Client'}</b>
                  {x.phone && x.email && <small>{x.email}</small>}
                  <span className="mob">{etat(x)}</span>
                </td>
                {evenements && (
                  <td className="opt">
                    <Link href={`${evenements}/${x.eventId}?onglet=tranches`}>{x.event}</Link>
                    <small>{x.organization}</small>
                  </td>
                )}
                <td className="opt">
                  {x.places}
                  <small>{MODES[x.mode]}</small>
                </td>
                {argent && (
                  <td>
                    <span className="remplissage">
                      <b>{francs(x.paidXof!)}</b> sur {francs(x.totalXof!)}
                      <i className="jauge" style={{ '--p': `${x.totalXof ? (x.paidXof! / x.totalXof) * 100 : 0}%` } as React.CSSProperties} />
                    </span>
                    <small>
                      {plural(x.payments, 'versement', 'versements')} sur {x.maxPayments}
                    </small>
                  </td>
                )}
                <td className="opt date">{petiteDate(x.deadline)}</td>
                <td className="opt">{etat(x)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.length === 500 && <p className="aide">Les 500 premiers.</p>}
    </>
  );
}
