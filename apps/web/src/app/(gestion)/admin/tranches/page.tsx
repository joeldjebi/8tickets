import { lire, type Recherche } from '@/gestion/filtre';
import { ReglesTranches } from '@/gestion/ReglesTranches';
import { SuiviTranches } from '@/gestion/SuiviTranches';
import type { TranchesGenerales } from '@/gestion/types-tranches';
import { Titre } from '@/gestion/ui';
import { Onglets } from '@/gestion/Vues';
import { asUser, requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const regles = me.role === 'super_admin' && me.access !== 'accountant' && (await lire(searchParams)).onglet === 'regles';
  const d = (await asUser<TranchesGenerales>('/admin/instalments'))!;
  return (
    <>
      <Titre titre="Paiement en plusieurs fois">Le client paie son billet petit à petit. Il le reçoit quand tout est payé.</Titre>
      {me.role === 'super_admin' && me.access !== 'accountant' && (
        <Onglets
          chemin="/admin/tranches"
          actif={regles ? 'regles' : 'suivi'}
          liste={[
            ['suivi', 'Clients', d.totals.running],
            ['regles', 'Règles'],
          ]}
        />
      )}
      {regles ? (
        <ReglesTranches regles={d.rules} />
      ) : (
        <section className="carte bloc">
          <h2>Clients qui paient en plusieurs fois</h2>
          <SuiviTranches suivi={d} evenements="/admin/evenements" />
        </section>
      )}
    </>
  );
}
