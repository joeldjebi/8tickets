import { notFound } from 'next/navigation';
import { HallForm } from '@/gestion/HallForm';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Venue } from '@/lib/api';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('super_admin');
  const { id } = await params;
  const list = (await asUser<{ halls: Venue[] }>('/admin/halls'))!;
  const hall = list.halls.find((h) => h.id === id);
  if (!hall) notFound();
  return (
    <>
      <Titre titre={hall.name} retour={['/admin/salles', 'Salles']}>
        {hall.events ? 'Les événements déjà en vente gardent le plan d’avant vos changements.' : hall.commune}
      </Titre>
      <HallForm hall={hall} halls={list.halls} />
    </>
  );
}
