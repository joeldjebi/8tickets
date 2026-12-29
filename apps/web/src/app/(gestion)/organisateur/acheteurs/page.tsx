import { lire, type Recherche } from '@/gestion/filtre';
import { Titre } from '@/gestion/ui';
import { VueAcheteurs } from '@/gestion/Vues';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('organizer', 'accountant');
  return (
    <>
      <Titre titre="Vos acheteurs">Pour protéger vos clients, leur numéro et leur e-mail sont en partie cachés.</Titre>
      <VueAcheteurs admin={false} chemin="/organisateur/acheteurs" valeurs={await lire(searchParams)} achats="/organisateur/ventes" />
    </>
  );
}
