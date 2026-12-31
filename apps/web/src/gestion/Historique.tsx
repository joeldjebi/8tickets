import Link from 'next/link';
import { asUser, type AuditList } from '@/lib/api';
import { vers, versApi, type Valeurs } from './filtre';
import { Filtres } from './Filtres';
import { hour, petiteDate } from './format';
import { Pages } from './Tableaux';

const SUJETS: [string, string][] = [
  ['evenement', 'Événements'],
  ['prix', 'Prix'],
  ['portes', 'Portes et agents'],
  ['commission', 'Commission'],
  ['paiement', 'Moyens de paiement'],
  ['argent', 'Reversements et remboursements'],
  ['equipe', 'Équipe'],
  ['compte', 'Mots de passe'],
];
const SUITE: [string, string][] = [
  ['assurance', 'Assurances'],
  ['salle', 'Salles'],
  ['message', 'Messages'],
  ['app', 'App mobile'],
];

/** Qui a fait quoi, du plus récent au plus ancien, avec la valeur d'avant et celle d'après. */
export async function Historique({ admin, valeurs: v }: { admin: boolean; valeurs: Valeurs }) {
  const chemin = `/${admin ? 'admin' : 'organisateur'}/historique`;
  const r = await asUser<AuditList>(versApi(`/${admin ? 'admin' : 'organizer'}/audit`, v));
  const sujets = admin ? [...SUJETS, ...SUITE] : SUJETS.filter(([k]) => k !== 'paiement');
  return (
    <>
      <Filtres champs={[{ nom: 'sujet', titre: 'Sujet', tous: 'Tous les sujets', choix: sujets }]} valeurs={v} chercher={admin ? 'Personne, événement, organisateur' : 'Personne ou événement'} />
      <section className="carte bloc">
        {r?.list.length ? (
          <ol className="journal">
            {r.list.map((a) => (
              <li key={a.id}>
                <time dateTime={a.at}>
                  {petiteDate(a.at)}
                  <small>{hour(a.at)}</small>
                </time>
                <div>
                  <b>{a.action}</b>
                  {a.eventId && a.event && (
                    <>
                      {' : '}
                      <Link href={`/${admin ? 'admin' : 'organisateur'}/evenements/${a.eventId}`}>{a.event}</Link>
                    </>
                  )}
                  <small>
                    {a.name}
                    {admin && a.organization && !a.staff && `, ${a.organization}`}
                    {admin && a.staff && a.organization && `, chez ${a.organization}`}
                  </small>
                  {a.changes.length > 0 && (
                    <ul>
                      {a.changes.map((c, i) => (
                        <li key={i}>
                          <span>{c.what}</span>
                          {c.before !== null && <s>{c.before}</s>}
                          {c.after !== null && <b>{c.after}</b>}
                          {c.after === null && <span>retiré</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rien">
            Rien à montrer. {Object.keys(v).length > 0 && <Link href={vers(chemin, {})}>Tout effacer</Link>}
          </p>
        )}
        {r && r.total > 0 && <Pages {...r} chemin={chemin} valeurs={v} un="action" plusieurs="actions" />}
      </section>
      <p className="aide">L’historique commence le jour de la mise en place de cette page. Personne ne peut le modifier.</p>
    </>
  );
}
