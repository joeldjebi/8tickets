import { lire, type Recherche } from '@/gestion/filtre';
import { Creer, Titre } from '@/gestion/ui';
import { VueEvenements } from '@/gestion/Vues';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const boss = (await requireRole('admin', 'assistant', 'accountant')).role === 'super_admin';
  return (
    <>
      <Titre titre="Événements" action={boss && <Creer href="/admin/evenements/nouveau" />} />
      <VueEvenements admin chemin="/admin/evenements" valeurs={await lire(searchParams)} />
    </>
  );
}
