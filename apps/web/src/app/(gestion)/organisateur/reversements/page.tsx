import { Reversements } from '@/gestion/Reversements';
import { Titre } from '@/gestion/ui';
import { requireRole } from '@/lib/api';

export default async function Page() {
  await requireRole('organizer', 'accountant');
  return (
    <>
      <Titre titre="Vos reversements">L’argent que 8Tickets vous verse : le prix des billets vendus, moins la commission.</Titre>
      <Reversements admin={false} />
    </>
  );
}
