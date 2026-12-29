import { Partenaires } from '@/gestion/Partenaires';
import { Titre } from '@/gestion/ui';
import { asUser, type Partners, requireRole } from '@/lib/api';

export default async function Page() {
  await requireRole('super_admin');
  const data = await asUser<Partners>('/admin/partners');
  return (
    <>
      <Titre titre="Partenaires de scan">Les structures qui scannent les billets avec leur propre application.</Titre>
      <Partenaires initial={data!} />
    </>
  );
}
