import Link from 'next/link';
import { lire, versApi, type Recherche } from '@/gestion/filtre';
import { Filtres } from '@/gestion/Filtres';
import { francs, nombre, petiteDate, plural } from '@/gestion/format';
import { Fichiers, taux } from '@/gestion/Tableaux';
import { Chiffre, Titre } from '@/gestion/ui';
import { asUser, requireRole, type OrganizerList } from '@/lib/api';

const CHAMPS = [
  {
    nom: 'vue',
    titre: 'Activité',
    tous: 'Tous les organisateurs',
    choix: [
      ['actifs', 'Avec un événement en ligne'],
      ['ventes', 'Avec des ventes'],
      ['calmes', 'Sans vente'],
    ] as [string, string][],
  },
  {
    nom: 'tri',
    titre: 'Trier',
    tous: 'Plus grosses ventes',
    choix: [
      ['places', 'Plus de billets vendus'],
      ['recent', 'Inscrits récemment'],
      ['nom', 'Par nom'],
    ] as [string, string][],
  },
];

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('super_admin', 'accountant');
  const v = await lire(searchParams);
  const r = await asUser<OrganizerList>(versApi('/admin/reports/organizers', v));
  const t = r?.totals;
  return (
    <>
      <Titre titre="Organisateurs" />
      <Filtres champs={CHAMPS} valeurs={v} chercher="Structure, contact ou e-mail" />
      {t && (
        <div className="chiffres">
          <Chiffre icone="organisateurs" nom="Organisateurs" valeur={nombre(t.organizers)} note={`${nombre(t.active)} avec un événement en ligne`} />
          <Chiffre icone="valide" nom="Billets vendus" valeur={nombre(t.seats)} />
          <Chiffre icone="ventes" nom="Ventes" valeur={francs(t.revenueXof)} note="Hors frais de service" />
          <Chiffre icone="argent" nom="Commission de 8Tickets" valeur={francs(t.commissionXof)} note={`Leur revient : ${francs(t.netXof)}`} />
        </div>
      )}
      <section className="carte bloc">
        <div className="tete">
          <h2>Structures</h2>
          <Fichiers admin genre="organisateurs" valeurs={v} vide={!r?.list.length} />
        </div>
        {!r?.list.length ? (
          <p className="rien">Aucun organisateur ne correspond.</p>
        ) : (
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Structure</th>
                  <th className="opt">Contact</th>
                  <th className="large">Inscription</th>
                  <th className="opt n">Événements</th>
                  <th className="opt n">Billets</th>
                  <th className="large n">Commission</th>
                  <th className="n">Ventes</th>
                </tr>
              </thead>
              <tbody>
                {r.list.map((g) => (
                  <tr key={g.id} className="lien">
                    <td>
                      <span className="nom">
                        <i className="rond" aria-hidden="true">
                          {g.name.trim().charAt(0).toUpperCase()}
                        </i>
                        <span>
                          <Link href={`/admin/organisateurs/${g.id}`}>{g.name}</Link>
                          <small>{g.house ? 'Votre structure' : g.online ? plural(g.online, 'événement en ligne', 'événements en ligne') : 'Rien en ligne'}</small>
                        </span>
                      </span>
                    </td>
                    <td className="opt">
                      {g.contact ?? 'Sans contact'}
                      {g.email && <small>{g.email}</small>}
                    </td>
                    <td className="large date">{petiteDate(g.createdAt)}</td>
                    <td className="opt n">{nombre(g.events)}</td>
                    <td className="opt n">{nombre(g.seats)}</td>
                    <td className="large n">
                      {francs(g.commissionXof)}
                      <small>
                        {taux(g.commissionBp)}
                        {g.ownBp !== null && ', taux propre'}
                      </small>
                    </td>
                    <td className="n">
                      <b>{francs(g.revenueXof)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
