import { EventForm } from '@/gestion/EventForm';
import { Questions } from '@/gestion/Questions';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Venue } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Promise<{ formulaire?: string }> }) {
  await requireRole('super_admin');
  const halls = (await asUser<Venue[]>('/halls')) ?? [];
  const complet = (await searchParams).formulaire !== undefined;
  const brouillon = complet ? null : ((await asUser<{ answers: Record<string, unknown> | null }>('/organizer/draft'))?.answers ?? null);
  return (
    <>
      <Titre titre="Nouvel événement" retour={['/admin/evenements', 'Événements']}>
        Il passe en ligne dès que vous le publiez.
      </Titre>
      {complet ? <EventForm halls={halls} direct base="/admin/evenements" /> : <Questions halls={halls} direct base="/admin/evenements" brouillon={brouillon} />}
    </>
  );
}
