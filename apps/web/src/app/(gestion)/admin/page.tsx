import Link from 'next/link';
import { lire, type Recherche } from '@/gestion/filtre';
import { plural } from '@/gestion/format';
import { Icon } from '@/gestion/ico';
import type { Refunds } from '@/gestion/Remboursements';
import { Ventes } from '@/gestion/Tableaux';
import { Creer, Evenements, Titre } from '@/gestion/ui';
import { VueStats } from '@/gestion/Vues';
import { asUser, requireRole, type EventList, type SaleList } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const [valeurs, events, refunds, sales] = await Promise.all([lire(searchParams), asUser<EventList>('/admin/reports/events'), asUser<Refunds>('/admin/payments/refunds'), asUser<SaleList>('/admin/reports/sales')]);
  const waiting = me.access === 'owner' ? (events?.counts.submitted ?? 0) : 0;
  const online = events?.list.filter((e) => e.status === 'published' && !e.past) ?? [];
  return (
    <>
      <Titre titre="Tableau de bord" action={me.access === 'owner' && <Creer href="/admin/evenements/nouveau" />} />
      {(waiting > 0 || !!refunds?.count) && (
        <div className="alertes">
          {waiting > 0 && (
            <Link href="/admin/evenements?vue=submitted">
              {plural(waiting, 'événement à valider', 'événements à valider')}
              <Icon name="suite" />
            </Link>
          )}
          {!!refunds?.count && (
            <Link href="/admin/remboursements">
              {plural(refunds.count, 'remboursement à faire', 'remboursements à faire')}
              <Icon name="suite" />
            </Link>
          )}
        </div>
      )}
      <VueStats admin chemin="/admin" valeurs={valeurs} />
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
