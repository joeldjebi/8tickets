import { AccordAssurance } from '@/gestion/Assurances';
import { Titre } from '@/gestion/ui';
import { requireRole } from '@/lib/api';

export default async function Page() {
  await requireRole('super_admin');
  return (
    <>
      <Titre titre="Nouvelle assurance" retour={['/admin/assurances', 'Assurances']}>
        Elle reçoit ses accès par e-mail, avec un lien valable 48 h.
      </Titre>
      <AccordAssurance />
    </>
  );
}
