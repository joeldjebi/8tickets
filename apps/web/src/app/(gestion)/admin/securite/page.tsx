import { redirect } from 'next/navigation';

/** Ancienne adresse, gardée pour les liens déjà enregistrés. */
export default function Page() {
  redirect('/admin/parametres/securite');
}
