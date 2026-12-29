import { EventForm } from '@/gestion/EventForm';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Venue } from '@/lib/api';

export default async function Page() {
  await requireRole('super_admin');
  const halls = (await asUser<Venue[]>('/halls')) ?? [];
  return (
    <>
      <Titre titre="Nouvel événement" retour={['/admin/evenements', 'Événements']}>Il passe en ligne dès que vous le publiez.</Titre>
      <EventForm halls={halls} direct base="/admin/evenements" />
    </>
  );
}
