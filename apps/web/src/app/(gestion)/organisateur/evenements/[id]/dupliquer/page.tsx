import { notFound } from 'next/navigation';
import { Dupliquer } from '@/gestion/Dupliquer';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type ManagedEvent } from '@/lib/api';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('organizer', 'assistant');
  const id = encodeURIComponent((await params).id);
  const event = await asUser<ManagedEvent>(`/organizer/events/${id}`);
  if (!event) notFound();
  return (
    <>
      <Titre titre="Ajouter des dates" retour={[`/organisateur/evenements/${id}`, event.title]} />
      <Dupliquer event={event} base="/organisateur/evenements" direct={false} />
    </>
  );
}
