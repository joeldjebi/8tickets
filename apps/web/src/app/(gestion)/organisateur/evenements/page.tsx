import { lire, type Recherche } from '@/gestion/filtre';
import { Creer, Titre } from '@/gestion/ui';
import { VueEvenements } from '@/gestion/Vues';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('organizer', 'assistant', 'accountant');
  return (
    <>
      <Titre titre="Vos événements" action={me.access !== 'accountant' && <Creer href="/organisateur/nouveau" />} />
      <VueEvenements admin={false} chemin="/organisateur/evenements" valeurs={await lire(searchParams)} />
    </>
  );
}
