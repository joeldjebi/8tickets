import { lire, type Recherche } from '@/gestion/filtre';
import { Titre } from '@/gestion/ui';
import { VueVentes } from '@/gestion/Vues';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('super_admin', 'accountant');
  return (
    <>
      <Titre titre="Ventes" />
      <VueVentes admin chemin="/admin/ventes" valeurs={await lire(searchParams)} />
    </>
  );
}
