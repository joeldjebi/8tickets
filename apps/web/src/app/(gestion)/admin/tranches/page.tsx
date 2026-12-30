import Link from 'next/link';
import { redirect } from 'next/navigation';
import { lire, type Recherche } from '@/gestion/filtre';
import { SuiviTranches } from '@/gestion/SuiviTranches';
import type { TranchesGenerales } from '@/gestion/types-tranches';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole } from '@/lib/api';

const REGLES = '/admin/parametres/tranches';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const agir = me.role === 'super_admin' && me.access !== 'accountant';
  // Ancienne adresse des règles.
  if (agir && (await lire(searchParams)).onglet === 'regles') redirect(REGLES);
  const d = (await asUser<TranchesGenerales>('/admin/instalments'))!;
  return (
    <>
      <Titre
        titre="Paiement en plusieurs fois"
        action={
          agir && (
            <Link className="btn cl" href={REGLES}>
              Modifier les règles
            </Link>
          )
        }
      >
        Le client paie son billet petit à petit. Il le reçoit quand tout est payé.
      </Titre>
      <section className="carte bloc">
        <h2>Clients qui paient en plusieurs fois</h2>
        <SuiviTranches suivi={d} evenements="/admin/evenements" />
      </section>
    </>
  );
}
