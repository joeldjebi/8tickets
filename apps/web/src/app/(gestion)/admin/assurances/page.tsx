import Link from 'next/link';
import { ecrirePourcent, francs, nombre, plural } from '@/gestion/format';
import type { Assurances, Compagnie } from '@/gestion/types-assurances';
import { Chiffre, Creer, Titre } from '@/gestion/ui';
import { asUser, requireRole } from '@/lib/api';

const etat = (c: Compagnie): [string, string] => (c.paused ? ['', 'Désactivée'] : !c.joined ? ['submitted', 'Accès envoyés'] : !c.offerAt ? ['submitted', 'Offre à faire'] : ['published', 'Active']);

export default async function Page() {
  await requireRole('super_admin');
  const { list, rules } = (await asUser<Assurances>('/admin/insurance'))!;
  const total = (de: (c: Compagnie) => number) => list.reduce((n, c) => n + de(c), 0);
  return (
    <>
      <Titre titre="Assurances" action={<Creer href="/admin/assurances/nouvelle">Nouvelle assurance</Creer>}>
        Les compagnies qui remboursent vos clients quand ils ont un empêchement.
      </Titre>
      {!rules.on && (
        <p className="avis">
          L’assurance est désactivée : rien n’est proposé aux clients. <Link href="/admin/parametres/assurance">L’activer dans « Paramètres »</Link>
        </p>
      )}
      {list.length > 0 && (
        <div className="chiffres trois">
          <Chiffre nom="Billets assurés" valeur={nombre(total((c) => c.accounts.policies))} />
          <Chiffre nom="Votre commission" valeur={francs(total((c) => c.accounts.commissionXof))} />
          <Chiffre nom="À rembourser aux clients" valeur={francs(total((c) => c.accounts.dueXof))} note="Avec l’argent des assurances" />
        </div>
      )}
      <section className="carte bloc">
        <h2>Compagnies</h2>
        {list.length ? (
          <div className="tableau">
            <table>
              <thead>
                <tr>
                  <th>Compagnie</th>
                  <th className="opt">Taux</th>
                  <th className="opt">Demandes en attente</th>
                  <th className="opt n">Gardé pour elle</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => {
                  const [ton, dit] = etat(c);
                  return (
                    <tr key={c.id} className="lien">
                      <td>
                        <Link href={`/admin/assurances/${c.id}`}>{c.name}</Link>
                        <small>{c.email}</small>
                      </td>
                      <td className="opt">{c.offerAt ? ecrirePourcent(c.ratePercent) : 'Pas encore'}</td>
                      <td className="opt">
                        {nombre(c.open)}
                        {c.late > 0 && <small className="erreur">{plural(c.late, 'en retard', 'en retard')}</small>}
                      </td>
                      <td className="opt n">
                        {francs(c.accounts.keptXof)}
                        {c.accounts.dueXof > c.accounts.keptXof && <small className="erreur">Il manque {francs(c.accounts.dueXof - c.accounts.keptXof)}</small>}
                      </td>
                      <td>
                        <span className={`etat ${ton}`}>{dit}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rien">Aucune assurance pour le moment.</p>
        )}
      </section>
    </>
  );
}
