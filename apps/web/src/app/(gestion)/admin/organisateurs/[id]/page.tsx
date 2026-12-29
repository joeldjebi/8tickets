import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Commission } from '@/gestion/Commission';
import { lire, type Recherche } from '@/gestion/filtre';
import { francs, nombre, petiteDate, plural, ROLES, shortDay } from '@/gestion/format';
import { taux } from '@/gestion/Tableaux';
import { Chiffre, Groupe, Titre } from '@/gestion/ui';
import { Onglets, VueAcheteurs, VueEvenements, VueStats, VueVentes } from '@/gestion/Vues';
import { asUser, requireRole, type OrganizerDetail } from '@/lib/api';

const ONGLETS = ['resume', 'evenements', 'ventes', 'acheteurs', 'commission', 'infos'];

/** Tout sur un organisateur : ses chiffres, ses événements, ses ventes, ses acheteurs et ses comptes. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const { id } = await params;
  const [g, v] = await Promise.all([asUser<OrganizerDetail>(`/admin/reports/organizers/${encodeURIComponent(id)}`), lire(searchParams)]);
  if (!g) notFound();
  const chemin = `/admin/organisateurs/${id}`;
  const sa = me.role === 'super_admin';
  const onglet = ONGLETS.includes(v.onglet) && (v.onglet !== 'commission' || sa) ? v.onglet : 'resume';
  const general = onglet === 'commission' ? (await asUser<{ percent: number }>('/admin/commission'))?.percent : undefined;
  const vue = { admin: true, chemin, valeurs: { ...v, onglet }, fixes: { organisateur: id } };
  const etats = [
    ['en ligne', g.online],
    ['à valider', g.submitted],
    ['à corriger', g.rejected],
    ['brouillons', g.drafts],
    ['passés', g.past],
    ['annulés', g.cancelled],
  ] as const;
  return (
    <>
      <Titre
        titre={g.name}
        retour={['/admin/organisateurs', 'Organisateurs']}
        etat={<span className={`etat ${g.online ? 'published' : ''}`}>{g.online ? plural(g.online, 'événement en ligne', 'événements en ligne') : 'Rien en ligne'}</span>}
        action={
          g.email && (
            <a className="btn cl" href={`mailto:${g.email}`}>
              Écrire à {g.contact ?? 'l’organisateur'}
            </a>
          )
        }
      >
        {g.contact && `${g.contact}, ${g.email}. `}Inscrit le {shortDay(g.createdAt)}.
      </Titre>
      <Onglets
        chemin={chemin}
        actif={onglet}
        liste={[
          ['resume', 'Vue d’ensemble'],
          ['evenements', 'Événements', g.events],
          ['ventes', 'Ventes', g.orders],
          ['acheteurs', 'Acheteurs'],
          ...(sa ? ([['commission', 'Commission']] as [string, string][]) : []),
          ['infos', 'Informations'],
        ]}
      />
      {onglet === 'resume' && (
        <VueStats {...vue} periode="tout">
          <section className="carte bloc">
            <h2>Événements</h2>
            <dl className="fiche-infos">
              {etats.map(([nom, n]) => (
                <div key={nom}>
                  <dt>{nom.charAt(0).toUpperCase() + nom.slice(1)}</dt>
                  <dd>{nombre(n)}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="carte bloc">
            <h2>À savoir</h2>
            <dl className="fiche-infos">
              <dt>Lui revient depuis le début</dt>
              <dd>
                <Link href={`/admin/reversements?organisateur=${id}`}>{francs(g.netXof)}</Link>
              </dd>
              <dt>Commission de 8Tickets</dt>
              <dd>
                {taux(g.commissionBp)} <small>{g.ownBp === null ? 'taux par défaut' : 'taux propre'}</small>
              </dd>
              <dt>Première vente</dt>
              <dd>{g.firstSaleAt ? petiteDate(g.firstSaleAt) : 'Pas encore'}</dd>
              <dt>Dernière vente</dt>
              <dd>{g.lastSaleAt ? petiteDate(g.lastSaleAt) : 'Pas encore'}</dd>
              <dt>Billets contrôlés à l’entrée</dt>
              <dd>
                {nombre(g.entered)} sur {nombre(g.seats)}
              </dd>
              <dt>Remboursements à faire</dt>
              <dd>{g.refundCount ? <Link href="/admin/remboursements">{`${nombre(g.refundCount)}, ${francs(g.refundXof)}`}</Link> : 'Aucun'}</dd>
            </dl>
          </section>
        </VueStats>
      )}
      {onglet === 'evenements' && <VueEvenements {...vue} />}
      {onglet === 'ventes' && <VueVentes {...vue} />}
      {onglet === 'acheteurs' && <VueAcheteurs {...vue} achats={`${chemin}?onglet=ventes`} />}
      {onglet === 'commission' && (
        <>
          <Groupe titre="Commission" note="La part de 8Tickets sur les ventes de cet organisateur.">
            <Commission id={id} pour="organisateur" value={g.ownBp === null ? null : g.ownBp / 100} general={general} />
          </Groupe>
          <section className="carte bloc">
            <h2>Événements avec leur propre taux</h2>
            {g.exceptions.length ? (
              <dl className="fiche-infos">
                {g.exceptions.map((e) => (
                  <div key={e.id}>
                    <dt>
                      <Link href={`/admin/evenements/${e.id}`}>{e.title}</Link>
                    </dt>
                    <dd>{taux(e.commissionBp)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="rien">Aucun : tous ses événements suivent le taux ci-dessus. Pour en changer un seul, ouvrez l’événement, puis « Commission et plafond ».</p>
            )}
          </section>
        </>
      )}
      {onglet === 'infos' && (
        <>
          <div className="chiffres trois">
            <Chiffre icone="evenements" nom="Inscription" valeur={petiteDate(g.createdAt)} />
            <Chiffre icone="equipe" nom="Comptes" valeur={nombre(g.users.length)} />
            <Chiffre icone="salles" nom="Salles demandées" valeur={nombre(g.halls.length)} />
          </div>
          <section className="carte bloc">
            <h2>Comptes</h2>
            {g.users.length ? (
              <div className="tableau">
                <table>
                  <thead>
                    <tr>
                      <th>Nom</th>
                      <th className="opt">E-mail</th>
                      <th className="opt">Rôle</th>
                      <th>Créé le</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.users.map((u) => (
                      <tr key={u.id}>
                        <td>
                          <b>{u.name}</b>
                          <small className="mob">{u.email}</small>
                        </td>
                        <td className="opt">
                          <a href={`mailto:${u.email}`}>{u.email}</a>
                        </td>
                        <td className="opt">{u.role === 'super_admin' ? 'Super admin' : ROLES[u.access]}</td>
                        <td className="date">{petiteDate(u.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rien">Aucun compte rattaché.</p>
            )}
          </section>
          <section className="carte bloc">
            <h2>Salles demandées</h2>
            {g.halls.length ? (
              <div className="tableau">
                <table>
                  <thead>
                    <tr>
                      <th>Salle</th>
                      <th className="opt">Commune</th>
                      <th>Demandée le</th>
                      <th>État</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.halls.map((h) => (
                      <tr key={h.id}>
                        <td>
                          <b>{h.name}</b>
                        </td>
                        <td className="opt">{h.commune}</td>
                        <td className="date">{petiteDate(h.createdAt)}</td>
                        <td>
                          <span className={`etat ${h.done ? 'published' : 'submitted'}`}>{h.done ? 'Traitée' : 'À traiter'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rien">Aucune demande de salle.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
