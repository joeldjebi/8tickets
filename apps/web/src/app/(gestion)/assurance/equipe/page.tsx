import { Equipe } from '@/gestion/Equipe';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Team } from '@/lib/api';

export default async function Page() {
  await requireRole('insurer');
  const team = await asUser<Team>('/team');
  return (
    <>
      <Titre titre="Équipe">Chacun a son propre accès : personne n’a besoin de votre mot de passe.</Titre>
      <Equipe initial={team!} espace="assurance" />
    </>
  );
}
