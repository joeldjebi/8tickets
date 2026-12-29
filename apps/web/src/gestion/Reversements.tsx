import Link from 'next/link';
import { asUser, type PayoutOverview } from '@/lib/api';
import { AnnulerVersement, Verser } from './Verser';
import { vers } from './filtre';
import { francs, nombre, petiteDate, plural } from './format';
import { Icon } from './ico';
import { Chiffre } from './ui';

/** Ce que 8Tickets doit et a versé. `verser` et `annuler` : gestes de 8Tickets, absents chez l'organisateur. */
export async function Reversements({ admin, organisateur, annuler = false }: { admin: boolean; organisateur?: string; annuler?: boolean }) {
  const api = `/${admin ? 'admin' : 'organizer'}/payouts`;
  const r = await asUser<PayoutOverview>(`${api}${admin && organisateur ? `?org=${encodeURIComponent(organisateur)}` : ''}`);
  if (!r) return <p className="rien">Cet organisateur n’existe pas.</p>;
  const { totals: t } = r;
  const page = `/${admin ? 'admin' : 'organisateur'}`;
  const seul = !admin || !!organisateur;
  const fichier = (format: string) => `/api${api}/export?format=${format}${admin && organisateur ? `&org=${encodeURIComponent(organisateur)}` : ''}`;
  return (
    <>
      <div className="chiffres">
        <Chiffre icone="reversements" nom={admin ? 'À verser maintenant' : 'À recevoir maintenant'} valeur={francs(t.readyXof)} note="Événements terminés" />
        <Chiffre icone="historique" nom={t.dueXof < 0 ? 'Trop versé' : admin ? 'Reste dû en tout' : 'Vous revient encore'} valeur={francs(Math.abs(t.dueXof))} note={t.dueXof < 0 ? 'À récupérer ou à déduire' : 'Avec les événements à venir'} />
        <Chiffre icone="valide" nom="Déjà versé" valeur={francs(t.paidXof)} note={plural(r.list.filter((p) => !p.cancelledAt).length, 'reversement', 'reversements')} />
        <Chiffre icone="argent" nom={admin ? 'Part des organisateurs' : 'Votre part des ventes'} valeur={francs(t.netXof)} note="Ventes moins commission" part={t.netXof > 0 ? Math.min(1, t.paidXof / t.netXof) : 0} />
      </div>
      {admin && !organisateur && (
        <section className="carte bloc">
          <h2>Par organisateur</h2>
          {r.organizers.length ? (
            <div className="tableau">
              <table>
                <thead>
                  <tr>
                    <th>Organisateur</th>
                    <th className="opt n">Sa part</th>
                    <th className="opt n">Déjà versé</th>
                    <th className="opt n">À verser maintenant</th>
                    <th className="n">Reste dû</th>
                  </tr>
                </thead>
                <tbody>
                  {r.organizers.map((o) => (
                    <tr key={o.id} className="lien">
                      <td>
                        <Link href={vers('/admin/reversements', { organisateur: o.id })}>{o.name}</Link>
                        <small className="mob">À verser maintenant : {francs(o.readyXof)}</small>
                      </td>
                      <td className="opt n">{francs(o.netXof)}</td>
                      <td className="opt n">{francs(o.paidXof)}</td>
                      <td className="opt n">{francs(o.readyXof)}</td>
                      <td className="n">
                        <b>{francs(o.dueXof)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rien">Aucune vente à reverser pour le moment.</p>
          )}
        </section>
      )}
      {seul && (
        <section className="carte bloc">
          <h2>Par événement</h2>
          {r.events.length ? (
            <div className="tableau">
              <table>
                <thead>
                  <tr>
                    <th>Événement</th>
                    <th className="opt">Date</th>
                    <th className="opt n">{admin ? 'Sa part' : 'Votre part'}</th>
                    <th className="opt n">Déjà versé</th>
                    <th className="n">Reste dû</th>
                  </tr>
                </thead>
                <tbody>
                  {r.events.map((e) => (
                    <tr key={e.id} className="lien">
                      <td>
                        <Link href={`${page}/evenements/${e.id}`}>{e.title}</Link>
                        <small>{e.cancelled ? 'Annulé' : e.past ? 'Terminé' : 'À venir'}</small>
                      </td>
                      <td className="opt date">{petiteDate(e.startsAt)}</td>
                      <td className="opt n">{francs(e.netXof)}</td>
                      <td className="opt n">{francs(e.paidXof)}</td>
                      <td className="n">
                        <b>{francs(e.dueXof)}</b>
                        {e.dueXof < 0 && <small>trop versé</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rien">Aucune vente pour le moment.</p>
          )}
        </section>
      )}
      {admin && <Verser key={organisateur} events={r.events} />}
      <section className="carte bloc">
        <div className="tete">
          <h2>{admin ? 'Reversements faits' : 'Reversements reçus'}</h2>
          {r.list.length > 0 && (
            <div className="fichiers" role="group" aria-label="Exporter le tableau">
              <a href={fichier('xlsx')} download>
                <Icon name="fichier" />
                Excel
              </a>
              <a href={fichier('csv')} download>
                <Icon name="fichier" />
                CSV
              </a>
            </div>
          )}
        </div>
        {r.list.length ? (
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Reçu</th>
                  {!seul && <th className="opt">Organisateur</th>}
                  <th className="opt">Événement</th>
                  <th className="opt">Date</th>
                  <th className="opt">Moyen</th>
                  <th className="n">Montant</th>
                </tr>
              </thead>
              <tbody>
                {r.list.map((p) => (
                  <tr key={p.id} className={p.cancelledAt ? 'raye' : undefined}>
                    <td>
                      <a href={`/api${api}/${p.id}/receipt`} target="_blank" rel="noreferrer">
                        {p.number}
                      </a>
                      {p.cancelledAt && <small>Annulé : {p.cancelReason}</small>}
                      <small className="mob">
                        {p.event}, {petiteDate(p.paidOn)}
                      </small>
                    </td>
                    {!seul && <td className="opt">{p.organization}</td>}
                    <td className="opt">{p.event}</td>
                    <td className="opt date">
                      {petiteDate(p.paidOn)}
                      {p.by && <small>par {p.by}</small>}
                    </td>
                    <td className="opt">
                      {p.method}
                      {p.reference && <small className="ref">{p.reference}</small>}
                      {p.note && <small>{p.note}</small>}
                    </td>
                    <td className="n">
                      <b>{francs(p.amountXof)}</b>
                      {annuler && !p.cancelledAt && <AnnulerVersement id={p.id} numero={p.number} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rien">{admin ? 'Aucun reversement enregistré.' : 'Aucun reversement reçu pour le moment.'}</p>
        )}
        {r.list.length > 0 && <p className="aide">{nombre(r.list.length)} au total. Touchez un numéro pour ouvrir son reçu en PDF.</p>}
      </section>
    </>
  );
}
