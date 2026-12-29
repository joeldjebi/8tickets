import Link from 'next/link';
import { lire, type Recherche } from '@/gestion/filtre';
import { Creer, Evenements, Titre } from '@/gestion/ui';
import { Ventes } from '@/gestion/Tableaux';
import { VueStats } from '@/gestion/Vues';
import { asUser, requireRole, type EventList, type SaleList } from '@/lib/api';

const ETAPES = [
  ['Déposez votre affiche', 'Le nom, la date et la description de votre événement.'],
  ['Fixez vos prix', 'Choisissez la salle, puis placez vos catégories sur son plan.'],
  ['Envoyez', 'Nous vérifions, puis votre événement passe en ligne.'],
];

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('organizer', 'accountant');
  const [valeurs, r, sales] = await Promise.all([lire(searchParams), asUser<EventList>('/organizer/reports/events'), asUser<SaleList>('/organizer/reports/sales')]);
  const next = r?.list.filter((e) => !(e.status === 'published' && e.past)) ?? [];
  const create = me.access === 'owner' && <Creer href="/organisateur/nouveau" />;
  if (!r?.list.length)
    return (
      <>
        <Titre titre="Vos événements" />
        <section className="debut">
          <h2>Mettez votre premier événement en vente</h2>
          <ol className="etapes">
            {ETAPES.map(([titre, texte]) => (
              <li key={titre}>
                <b>{titre}</b>
                <span>{texte}</span>
              </li>
            ))}
          </ol>
          {create}
        </section>
      </>
    );
  return (
    <>
      <Titre titre="Tableau de bord" action={create} />
      <VueStats admin={false} chemin="/organisateur" valeurs={valeurs} />
      <section className="carte bloc">
        <div className="tete">
          <h2>Dernières ventes</h2>
          <Link href="/organisateur/ventes">Tout voir</Link>
        </div>
        {sales?.list.length ? <Ventes list={sales.list.slice(0, 6)} admin={false} /> : <p className="rien">Aucune vente pour le moment.</p>}
      </section>
      <section className="carte bloc">
        <div className="tete">
          <h2>À venir</h2>
          <Link href="/organisateur/evenements">Tout voir</Link>
        </div>
        {next.length ? <Evenements events={next.slice(0, 5)} base="/organisateur/evenements" /> : <p className="rien">Aucun événement à venir.</p>}
      </section>
    </>
  );
}
