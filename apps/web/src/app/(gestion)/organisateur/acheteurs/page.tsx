import { lire, type Recherche } from '@/gestion/filtre';
import { Titre } from '@/gestion/ui';
import { VueAcheteurs } from '@/gestion/Vues';
import { requireRole } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  await requireRole('organizer', 'accountant');
  return (
    <>
      <Titre titre="Vos acheteurs">N’utilisez ces coordonnées que pour vos événements : ce sont des données personnelles.</Titre>
      <VueAcheteurs admin={false} chemin="/organisateur/acheteurs" valeurs={await lire(searchParams)} achats="/organisateur/ventes" />
    </>
  );
}
