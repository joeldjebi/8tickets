import { EventForm } from '@/gestion/EventForm';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Venue } from '@/lib/api';

export default async function Page() {
  await requireRole('organizer', 'assistant');
  const halls = (await asUser<Venue[]>('/halls')) ?? [];
  return (
    <>
      <Titre titre="Nouvel événement" retour={['/organisateur/evenements', 'Événements']}>Nous le vérifions, puis il passe en ligne.</Titre>
      <EventForm halls={halls} base="/organisateur/evenements" />
    </>
  );
}
