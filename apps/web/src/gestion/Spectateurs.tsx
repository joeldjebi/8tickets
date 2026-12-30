import Link from 'next/link';
import { asUser, type AttendeeList, type AttendeeRow } from '@/lib/api';
import { vers, versApi, type Valeurs } from './filtre';
import { Filtres, type Champ } from './Filtres';
import { hour, nombre, petiteDate, plural } from './format';
import { Icon } from './ico';
import { Fichiers, Mail, Pages } from './Tableaux';
import { Chiffre } from './ui';
import { choix, lieux } from './Vues';

const ETATS: Record<AttendeeRow['state'], [string, string]> = {
  entres: ['Entré', 'published'],
  absents: ['Pas venu', 'rejected'],
  attendus: ['Attendu', ''],
};
const BILLETS: Record<AttendeeRow['kind'], string> = { achat: 'Acheté', recu: 'Reçu d’un proche', revente: 'Acheté en revente', invite: 'Invitation', papier: 'Billet papier' };
const App = ({ sur }: { sur: AttendeeRow['app'] }) => <>{sur === 'ios' ? 'iPhone' : sur ? 'Android' : 'Non'}</>;
/** « Bloc A/12 » se lit déjà ; une place libre n'a pas de siège. */
const place = (seat: string) => (seat.startsWith('Libre ') ? 'Place libre' : seat.replaceAll('/', ', '));

/** Qui vient aux événements, billet par billet : pour le super admin. */
export async function VueSpectateurs({ chemin, valeurs: v }: { chemin: string; valeurs: Valeurs }) {
  const [r, c] = await Promise.all([asUser<AttendeeList>(versApi('/admin/reports/attendees', v)), choix(true)]);
  const champs: Champ[] = [
    ...lieux(c, v, {}),
    {
      nom: 'vue',
      titre: 'Présence',
      tous: 'Présents ou non',
      choix: [
        ['entres', 'Entrés'],
        ['absents', 'Pas venus'],
        ['attendus', 'Attendus'],
      ],
    },
    {
      nom: 'tri',
      titre: 'Trier',
      tous: 'Événements récents d’abord',
      choix: [
        ['ancien', 'Événements anciens d’abord'],
        ['entree', 'Dernières entrées d’abord'],
      ],
    },
  ];
  const t = r?.totals;
  return (
    <>
      <Filtres champs={champs} valeurs={v} periode="tout" chercher="Nom, téléphone, e-mail, événement" />
      {!r || !t ? (
        <p className="rien">
          Ces filtres ne donnent rien de lisible. <Link href={chemin}>Tout effacer</Link>
        </p>
      ) : (
        <>
          <div className="chiffres">
            <Chiffre icone="ventes" nom="Billets" valeur={nombre(t.tickets)} note="Achetés, offerts ou sur papier" />
            <Chiffre icone="porte" nom="Entrés" valeur={nombre(t.entered)} part={t.tickets ? t.entered / t.tickets : 0} />
            <Chiffre icone="fermer" nom="Pas venus" valeur={nombre(t.absent)} note="Événement passé, billet jamais scanné" />
            <Chiffre icone="mobile" nom="Billets dans l’app" valeur={nombre(t.app)} part={t.tickets ? t.app / t.tickets : 0} />
          </div>
          <section className="carte bloc">
            <div className="tete">
              <h2>Historique des spectateurs</h2>
              <Fichiers admin genre="spectateurs" valeurs={v} vide={!r.total} />
            </div>
            <p className="aide">Une ligne par billet. Si une personne achète pour ses amis, ses coordonnées s’affichent sur chaque billet, sauf ceux qu’elle leur a envoyés. La période porte sur la date de l’événement.</p>
            {r.list.length ? (
              <div className="tableau">
                <table>
                  <thead>
                    <tr>
                      <th>Spectateur</th>
                      <th className="opt">Événement</th>
                      <th className="opt">Place</th>
                      <th className="large">Billet</th>
                      <th className="large">App</th>
                      <th>Présence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.list.map((a) => (
                      <tr key={a.id}>
                        <td>
                          <span className="nom">
                            <i className="rond clair" aria-hidden="true">
                              <Icon name="acheteurs" />
                            </i>
                            <span>
                              <b>{a.name ?? a.phone ?? a.email ?? (a.kind === 'papier' ? 'Billet papier' : 'Sans coordonnées')}</b>
                              {a.email && (a.name || a.phone) && <Mail>{a.email}</Mail>}
                              <small className="mob">
                                {a.event}, {petiteDate(a.startsAt)}
                              </small>
                            </span>
                          </span>
                        </td>
                        <td className="opt">
                          <Link href={`/admin/evenements/${a.eventId}`}>{a.event}</Link>
                          <small>{petiteDate(a.startsAt)}</small>
                        </td>
                        <td className="opt">
                          {place(a.seat)}
                          <small>{a.category}</small>
                        </td>
                        <td className="large">{BILLETS[a.kind]}</td>
                        <td className="large">
                          <App sur={a.app} />
                        </td>
                        <td>
                          <span className={`etat ${ETATS[a.state][1]}`}>{ETATS[a.state][0]}</span>
                          {a.enteredAt && <small>à {hour(a.enteredAt)}</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rien">{r.total ? 'Cette page est vide.' : 'Aucun spectateur ne correspond.'}</p>
            )}
            {r.total > 0 && <Pages {...r} chemin={chemin} valeurs={v} un="billet" plusieurs="billets" />}
          </section>
          <p className="aide">
            {plural(t.app, 'billet est ouvert', 'billets sont ouverts')} dans l’app 8Tickets. <Link href={vers('/admin/app', {})}>Voir les installations de l’app</Link>
          </p>
        </>
      )}
    </>
  );
}
