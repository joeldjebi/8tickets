import { EventForm } from '@/gestion/EventForm';
import { Questions } from '@/gestion/Questions';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Venue } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Promise<{ formulaire?: string }> }) {
  await requireRole('organizer', 'assistant');
  const halls = (await asUser<Venue[]>('/halls')) ?? [];
  const complet = (await searchParams).formulaire !== undefined;
  const brouillon = complet ? null : ((await asUser<{ answers: Record<string, unknown> | null }>('/organizer/draft'))?.answers ?? null);
  return (
    <>
      <Titre titre="Nouvel événement" retour={['/organisateur/evenements', 'Événements']}>
        Nous le vérifions, puis il passe en ligne.
      </Titre>
      {complet ? <EventForm halls={halls} base="/organisateur/evenements" /> : <Questions halls={halls} base="/organisateur/evenements" brouillon={brouillon} />}
    </>
  );
}
