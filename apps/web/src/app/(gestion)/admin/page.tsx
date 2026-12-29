import Link from 'next/link';
import { lire, type Recherche } from '@/gestion/filtre';
import { Actualiser } from '@/gestion/Actualiser';
import { day, francs, nombre, plural } from '@/gestion/format';
import type { Refunds } from '@/gestion/Remboursements';
import { Ventes } from '@/gestion/Tableaux';
import { Chiffre, Creer, Evenements, Titre } from '@/gestion/ui';
import { VueStats } from '@/gestion/Vues';
import { asUser, requireRole, type EventList, type PayoutOverview, type SaleList } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const [valeurs, events, refunds, sales, payouts] = await Promise.all([lire(searchParams), asUser<EventList>('/admin/reports/events'), asUser<Refunds>('/admin/payments/refunds'), asUser<SaleList>('/admin/reports/sales'), asUser<PayoutOverview>('/admin/payouts')]);
  const waiting = me.access === 'owner' ? (events?.counts.submitted ?? 0) : 0;
  const online = events?.list.filter((e) => e.status === 'published' && !e.past) ?? [];
  return (
    <>
      <Titre
        titre="Vue d’ensemble"
        action={
          <div className="gestes">
            <Actualiser />
            {me.access === 'owner' && <Creer href="/admin/evenements/nouveau" />}
          </div>
        }
      >
        <span className="date">{day(new Date().toISOString())}</span>
      </Titre>
      <VueStats
        admin
        chemin="/admin"
        valeurs={valeurs}
        ensemble={{
          cartes: (
            <>
              <Chiffre icone="evenements" nom="Événements en ligne" valeur={nombre(online.length)} note={plural(online.reduce((n, e) => n + e.sold, 0), 'place vendue', 'places vendues')} />
              <Chiffre icone="reversements" nom="À reverser aux organisateurs" valeur={francs(Math.max(0, payouts?.totals.dueXof ?? 0))} note="Avec les événements à venir" />
            </>
          ),
          traiter: [
            ...(me.access === 'owner' ? [{ icone: 'evenements' as const, nom: 'Événements à valider', valeur: waiting, href: '/admin/evenements?vue=submitted' }] : []),
            { icone: 'remboursements', nom: 'Remboursements à faire', valeur: refunds?.count ?? 0, href: '/admin/remboursements' },
            { icone: 'reversements', nom: 'À verser maintenant', valeur: Math.max(0, payouts?.totals.readyXof ?? 0), argent: true, href: '/admin/reversements' },
          ],
        }}
      />
      <section className="carte bloc">
        <div className="tete">
          <h2>Dernières ventes</h2>
          <Link href="/admin/ventes">Tout voir</Link>
        </div>
        {sales?.list.length ? <Ventes list={sales.list.slice(0, 6)} admin /> : <p className="rien">Aucune vente pour le moment.</p>}
      </section>
      <section className="carte bloc">
        <div className="tete">
          <h2>Prochains événements</h2>
          <Link href="/admin/evenements">Tout voir</Link>
        </div>
        {online.length ? <Evenements events={online.slice(0, 5)} base="/admin/evenements" owner /> : <p className="rien">Aucun événement en ligne.</p>}
      </section>
    </>
  );
}
