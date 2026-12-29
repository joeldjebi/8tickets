import { VueAvis } from '@/gestion/Avis';
import { lire, type Recherche } from '@/gestion/filtre';
import { Titre } from '@/gestion/ui';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('super_admin');
  return (
    <>
      <Titre titre="Avis">Notes et commentaires des personnes venues.</Titre>
      <VueAvis admin={true} chemin="/admin/avis" valeurs={await lire(searchParams)} />
    </>
  );
}
