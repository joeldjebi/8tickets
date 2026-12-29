import { lire, type Recherche } from '@/gestion/filtre';
import { Titre } from '@/gestion/ui';
import { VueVentes } from '@/gestion/Vues';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('organizer', 'accountant');
  return (
    <>
      <Titre titre="Vos ventes" />
      <VueVentes admin={false} chemin="/organisateur/ventes" valeurs={await lire(searchParams)} />
    </>
  );
}
