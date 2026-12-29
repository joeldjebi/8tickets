import { lire, type Recherche } from '@/gestion/filtre';
import { Historique } from '@/gestion/Historique';
import { Titre } from '@/gestion/ui';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('organizer');
  return (
    <>
      <Titre titre="Historique">Qui a changé quoi, et quand.</Titre>
      <Historique admin={false} valeurs={await lire(searchParams)} />
    </>
  );
}
