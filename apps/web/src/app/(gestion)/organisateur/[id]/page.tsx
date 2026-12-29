import { redirect } from 'next/navigation';

/** Ancienne adresse des événements, gardée pour les liens déjà enregistrés. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/organisateur/evenements/${encodeURIComponent((await params).id)}`);
}
