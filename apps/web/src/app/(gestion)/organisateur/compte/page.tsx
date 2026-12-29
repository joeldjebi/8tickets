import { Compte } from '@/gestion/Compte';
import { Titre } from '@/gestion/ui';
import { requireRole } from '@/lib/api';

export default async function Page() {
  const me = await requireRole('organizer', 'assistant', 'accountant');
  return (
    <>
      <Titre titre="Mon compte" />
      <Compte me={me} />
    </>
  );
}
