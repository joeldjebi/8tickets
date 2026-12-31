import { DemandesAssurance } from '@/gestion/DemandesAssurance';
import type { AccueilAssurance, Demandes } from '@/gestion/types-assurances';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole } from '@/lib/api';

export default async function Page() {
  await requireRole('insurer', 'assistant');
  const [d, accueil] = await Promise.all([asUser<Demandes>('/insurer/claims'), asUser<AccueilAssurance>('/insurer/overview')]);
  return (
    <>
      <Titre titre="Demandes" />
      <DemandesAssurance initial={d!} recupere={accueil!.accounts.resoldXof} />
    </>
  );
}
