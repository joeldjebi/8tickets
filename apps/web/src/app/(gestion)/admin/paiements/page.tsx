import { redirect } from 'next/navigation';
import { lire, type Recherche } from '@/gestion/filtre';

/** Ancienne adresse, gardée pour les liens déjà enregistrés. */
export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const { onglet } = await lire(searchParams);
  redirect(onglet === 'remboursements' ? '/admin/remboursements' : onglet === 'regles' ? '/admin/parametres' : '/admin/parametres/paiements');
}
