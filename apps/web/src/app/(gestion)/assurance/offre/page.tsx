import { OffreAssurance } from '@/gestion/OffreAssurance';
import type { MonOffre } from '@/gestion/types-assurances';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole } from '@/lib/api';

export default async function Page() {
  await requireRole('insurer');
  const offre = (await asUser<MonOffre>('/insurer/offer'))!;
  return (
    <>
      <Titre titre="Mon offre">Un changement vaut pour les prochains achats.</Titre>
      <OffreAssurance offre={offre} />
    </>
  );
}
