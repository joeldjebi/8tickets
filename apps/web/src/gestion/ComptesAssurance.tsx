import { AnnulerMouvement } from './Assurances';
import { francs, petiteDate } from './format';
import type { Argent, Comptes } from './types-assurances';

/** L'argent gardé pour la compagnie, ligne par ligne. `sa` : vu par 8Tickets, sinon par elle. */
export function DetailComptes({ c, sa }: { c: Comptes; sa: boolean }) {
  const lignes: [string, number, string?][] = [
    ['Assurances vendues', c.premiumsXof],
    [sa ? 'Votre commission' : 'Commission de 8Tickets', -c.commissionXof],
    ['Billets revendus', c.resoldXof, 'Après la part de 8Tickets et de l’organisateur'],
    ['Événements annulés', c.recoveredXof, 'Billets déjà remboursés, rendus par l’organisateur'],
    ['Clients remboursés', -c.refundedXof],
    [sa ? 'Reçu d’elle' : 'Envoyé à 8Tickets', c.depositsXof],
    [sa ? 'Versé à elle' : 'Reçu de 8Tickets', -c.payoutsXof],
  ];
  const manque = Math.max(0, c.dueXof - c.keptXof);
  return (
    <section className="carte bloc">
      <h2>{sa ? 'L’argent de l’assurance' : 'Le détail'}</h2>
      <ul className="rangs-carte">
        {lignes
          .filter(([, n], i) => n || i < 2)
          .map(([nom, n, aide]) => (
            <li key={nom}>
              <span>
                {nom}
                {aide && <small>{aide}</small>}
              </span>
              <b>{n < 0 ? `− ${francs(-n)}` : francs(n)}</b>
            </li>
          ))}
        <li>
          <span>
            <strong>{sa ? 'Gardé pour elle' : 'Gardé pour vous'}</strong>
          </span>
          <b>{c.keptXof < 0 ? `− ${francs(-c.keptXof)}` : francs(c.keptXof)}</b>
        </li>
        <li className={c.dueXof ? 'urgent' : undefined}>
          <span>
            <strong>À rembourser aux clients</strong>
            <small>{sa ? 'Payé avec cet argent. S’il en manque, elle vous l’envoie d’abord.' : 'Payé avec cet argent. S’il en manque, envoyez-le d’abord à 8Tickets.'}</small>
          </span>
          <b>{francs(c.dueXof)}</b>
        </li>
      </ul>
      {manque > 0 && (
        <p className="avis">
          Il manque {francs(manque)}. {sa ? 'Demandez cette somme à l’assurance avant de rembourser.' : 'Envoyez cette somme à 8Tickets pour que vos clients soient remboursés.'}
        </p>
      )}
    </section>
  );
}

export const Mouvements = ({ argent: a, sa }: { argent: Argent; sa: boolean }) => (
  <section className="carte bloc">
    <h2>Versements</h2>
    {a.moves.length ? (
      <div className="tableau">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Versement</th>
              <th className="opt">Référence</th>
              <th className="n">Montant</th>
              {sa && (
                <th>
                  <span className="vh">Action</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {a.moves.map((m) => (
              <tr key={m.id}>
                <td className="date">{petiteDate(m.paidOn)}</td>
                <td>
                  <b>{m.kind === 'payout' ? (sa ? 'Versé à l’assurance' : 'Reçu de 8Tickets') : sa ? 'Reçu de l’assurance' : 'Envoyé à 8Tickets'}</b>
                  <small>{m.cancelledAt ? `Annulé le ${petiteDate(m.cancelledAt)}` : m.method}</small>
                </td>
                <td className="opt">{m.reference}</td>
                <td className="n">{m.cancelledAt ? <s>{francs(m.amountXof)}</s> : <b>{francs(m.amountXof)}</b>}</td>
                {sa && <td className="n">{!m.cancelledAt && <AnnulerMouvement id={a.id} mouvement={m.id} montant={m.amountXof} />}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <p className="rien">Aucun versement pour le moment.</p>
    )}
  </section>
);
