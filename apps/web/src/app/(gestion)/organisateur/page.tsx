import Link from 'next/link';
import { lire, type Recherche } from '@/gestion/filtre';
import { Actualiser } from '@/gestion/Actualiser';
import { day, francs, nombre, plural } from '@/gestion/format';
import { Chiffre, Creer, Evenements, Titre } from '@/gestion/ui';
import { Ventes } from '@/gestion/Tableaux';
import { VueStats } from '@/gestion/Vues';
import { asUser, requireRole, type EventList, type PayoutOverview, type SaleList } from '@/lib/api';

const ETAPES = [
  ['Déposez votre affiche', 'Le nom, la date et la description de votre événement.'],
  ['Fixez vos prix', 'Choisissez la salle, puis placez vos catégories sur son plan.'],
  ['Envoyez', 'Nous vérifions, puis votre événement passe en ligne.'],
];

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('organizer', 'accountant');
  const [valeurs, r, sales, payouts] = await Promise.all([lire(searchParams), asUser<EventList>('/organizer/reports/events'), asUser<SaleList>('/organizer/reports/sales'), asUser<PayoutOverview>('/organizer/payouts')]);
  const next = r?.list.filter((e) => !(e.status === 'published' && e.past)) ?? [];
  const online = next.filter((e) => e.status === 'published');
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
      <Titre
        titre="Vue d’ensemble"
        action={
          <div className="gestes">
            <Actualiser />
            {create}
          </div>
        }
      >
        <span className="date">{day(new Date().toISOString())}</span>
      </Titre>
      <VueStats
        admin={false}
        chemin="/organisateur"
        valeurs={valeurs}
        ensemble={{
          cartes: (
            <>
              <Chiffre icone="evenements" nom="Événements en ligne" valeur={nombre(online.length)} note={plural(online.reduce((n, e) => n + e.sold, 0), 'place vendue', 'places vendues')} />
              <Chiffre icone="reversements" nom="À recevoir maintenant" valeur={francs(Math.max(0, payouts?.totals.readyXof ?? 0))} note="Événements terminés" />
            </>
          ),
          traiter: [
            { icone: 'crayon', nom: 'Événements à corriger', valeur: r.counts.rejected ?? 0, href: '/organisateur/evenements?vue=rejected' },
            { icone: 'evenements', nom: 'Brouillons à terminer', valeur: r.counts.draft ?? 0, href: '/organisateur/evenements?vue=draft' },
            { icone: 'historique', nom: 'En attente de notre validation', valeur: r.counts.submitted ?? 0 },
          ],
        }}
      />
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
