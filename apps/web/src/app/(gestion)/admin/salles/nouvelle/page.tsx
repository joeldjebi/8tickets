import { HallForm } from '@/gestion/HallForm';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Venue } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Promise<{ nom?: string; commune?: string; demande?: string }> }) {
  await requireRole('super_admin');
  const { halls } = (await asUser<{ halls: Venue[] }>('/admin/halls'))!;
  const { nom = '', commune = '', demande } = await searchParams;
  return (
    <>
      <Titre titre="Nouvelle salle" retour={['/admin/salles', 'Salles']} />
      <HallForm halls={halls} initial={{ name: String(nom), commune: String(commune), request: demande && encodeURIComponent(String(demande)) }} />
    </>
  );
}
