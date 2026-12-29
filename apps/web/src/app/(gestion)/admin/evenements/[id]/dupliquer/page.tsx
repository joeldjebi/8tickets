import { notFound } from 'next/navigation';
import { Dupliquer } from '@/gestion/Dupliquer';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type ManagedEvent } from '@/lib/api';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('admin');
  const id = encodeURIComponent((await params).id);
  const event = await asUser<ManagedEvent>(`/admin/events/${id}`);
  if (!event?.mine) notFound();
  return (
    <>
      <Titre titre="Ajouter des dates" retour={[`/admin/evenements/${id}`, event.title]} />
      <Dupliquer event={event} base="/admin/evenements" direct />
    </>
  );
}
