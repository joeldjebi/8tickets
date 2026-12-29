import { lire, type Recherche } from '@/gestion/filtre';
import { VueSpectateurs } from '@/gestion/Spectateurs';
import { Titre } from '@/gestion/ui';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('super_admin', 'accountant');
  return (
    <>
      <Titre titre="Spectateurs">Les personnes qui viennent aux événements, et si elles sont entrées.</Titre>
      <VueSpectateurs chemin="/admin/spectateurs" valeurs={await lire(searchParams)} />
    </>
  );
}
