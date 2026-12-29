import Link from 'next/link';
import { asUser } from '@/lib/api';
import './confort.css';
import { vers, versApi, type Valeurs } from './filtre';
import { Filtres, type Champ } from './Filtres';
import { nombre, petiteDate, plural } from './format';
import { Masquer } from './Masquer';
import { Pages } from './Tableaux';
import { choix } from './Vues';

interface Liste {
  list: { id: string; rating: number; comment: string | null; eventId: string; event: string; organization: string; updatedAt: string; category: string | null; author?: string | null; hidden?: boolean }[];
  count: number;
  average: number | null;
  notes: { rating: number; count: number }[];
  /** Super admin seulement. */
  hidden?: number;
  page: number;
  total: number;
  pages: number;
}
const Etoiles = ({ note }: { note: number }) => (
  <span className="etoiles" role="img" aria-label={`${note} sur 5`}>
    {'★'.repeat(note)}
    <s>{'★'.repeat(5 - note)}</s>
  </span>
);

/** Ce que les spectateurs ont pensé, une fois l'événement terminé. */
export async function VueAvis({ admin, chemin, valeurs: v }: { admin: boolean; chemin: string; valeurs: Valeurs }) {
  const masques = admin && v.vue === 'hidden';
  // L'API n'attend que ces filtres : une adresse bricolée ne la gêne pas.
  const { organisateur = '', evenement = '', page = '', tri = '' } = v;
  const note = /^[1-5]$/.test(tri) ? tri : '';
  const base = versApi(`/${admin ? 'admin' : 'organizer'}/reviews`, { organisateur, evenement, page });
  const extra = [note && `rating=${note}`, masques && 'view=hidden'].filter(Boolean).join('&');
  const [r, c] = await Promise.all([asUser<Liste>(extra ? `${base}${base.includes('?') ? '&' : '?'}${extra}` : base), choix(admin)]);
  const events = c.events.filter((e) => !organisateur || e.orgId === organisateur);
  const champs: Champ[] = [
    ...(c.organizers.length > 1 ? [{ nom: 'organisateur', titre: 'Organisateur', tous: 'Tous les organisateurs', choix: c.organizers.map((o): [string, string] => [o.id, o.name]) }] : []),
    ...(events.length > 1 ? [{ nom: 'evenement', titre: 'Événement', tous: 'Tous les événements', choix: events.map((e): [string, string] => [e.id, e.name]) }] : []),
    { nom: 'tri', titre: 'Note', tous: 'Toutes les notes', choix: [5, 4, 3, 2, 1].map((n): [string, string] => [String(n), plural(n, 'étoile', 'étoiles')]) },
  ];
  const evenements = `/${admin ? 'admin' : 'organisateur'}/evenements`;
  return (
    <>
      <Filtres champs={champs} valeurs={v} garde={masques ? { vue: 'hidden' } : {}} />
      {!r ? (
        <p className="rien">
          Ces filtres ne donnent rien de lisible. <Link href={chemin}>Tout effacer</Link>
        </p>
      ) : (
        <>
          {!!r.count && !masques && (
            <section className="carte bloc moyenne">
              <div>
                <b>{String(r.average).replace('.', ',')}</b>
                <Etoiles note={Math.round(r.average!)} />
                <small>{plural(r.count, 'avis', 'avis')}</small>
              </div>
              <ul className="notes">
                {r.notes.map((n) => (
                  <li key={n.rating}>
                    <span>{plural(n.rating, 'étoile', 'étoiles')}</span>
                    <i className="jauge" style={{ '--p': `${(n.count / r.count) * 100}%` } as React.CSSProperties} />
                    <b>{nombre(n.count)}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="carte bloc">
            <div className="tete">
              <h2>{masques ? 'Avis masqués' : 'Ce qu’ils en disent'}</h2>
              {admin && (masques || !!r.hidden) && <Link href={vers(chemin, { organisateur, evenement }, masques ? {} : { vue: 'hidden' })}>{masques ? 'Retour aux avis visibles' : `Voir ${plural(r.hidden!, 'avis masqué', 'avis masqués')}`}</Link>}
            </div>
            {r.list.length ? (
              <ul className="lesavis">
                {r.list.map((a) => (
                  <li key={a.id}>
                    <header>
                      <Etoiles note={a.rating} />
                      {admin && <Masquer id={a.id} masque={!!a.hidden} />}
                    </header>
                    {a.comment && <p>{a.comment}</p>}
                    <small>
                      <Link href={`${evenements}/${a.eventId}`}>{a.event}</Link>
                      {[admin && a.organization, a.category, petiteDate(a.updatedAt), a.author].filter(Boolean).map((x) => ` · ${x}`)}
                    </small>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rien">{masques ? 'Aucun avis masqué.' : r.count ? 'Aucun avis ne correspond.' : 'Aucun avis pour le moment. Les spectateurs peuvent en donner un après l’événement.'}</p>
            )}
            {r.total > 0 && <Pages {...r} chemin={chemin} valeurs={v} un="avis" plusieurs="avis" />}
          </section>
        </>
      )}
    </>
  );
}
