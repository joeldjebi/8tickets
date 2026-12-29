import { lire, type Recherche } from '@/gestion/filtre';
import { Titre } from '@/gestion/ui';
import { VueAcheteurs } from '@/gestion/Vues';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('super_admin', 'accountant');
  return (
    <>
      <Titre titre="Acheteurs" />
      <VueAcheteurs admin chemin="/admin/acheteurs" valeurs={await lire(searchParams)} achats="/admin/ventes" />
    </>
  );
}
