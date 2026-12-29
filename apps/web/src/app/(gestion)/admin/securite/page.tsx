import { ReglageProtection } from '@/gestion/ProtectionBillets';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type Protection } from '@/lib/api';

export default async function Page() {
  await requireRole('super_admin');
  const protection = await asUser<Protection>('/admin/protection');
  return (
    <>
      <Titre titre="Sécurité des billets">Ce qui empêche un billet d’être copié ou utilisé deux fois. Un changement s’applique tout de suite.</Titre>
      <ReglageProtection initial={protection!} />
    </>
  );
}
