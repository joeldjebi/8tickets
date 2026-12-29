import { lire, type Recherche } from '@/gestion/filtre';
import { Reversements } from '@/gestion/Reversements';
import { Titre } from '@/gestion/ui';
import { asUser, requireRole, type OrganizerDetail } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const { organisateur } = await lire(searchParams);
  const g = organisateur ? await asUser<OrganizerDetail>(`/admin/reports/organizers/${encodeURIComponent(organisateur)}`) : null;
  return (
    <>
      <Titre titre={g ? g.name : 'Reversements'} retour={organisateur ? ['/admin/reversements', 'Tous les reversements'] : undefined}>
        Ce que 8Tickets doit aux organisateurs : le prix des billets vendus, moins la commission.
      </Titre>
      <Reversements admin organisateur={organisateur} annuler={me.role === 'super_admin'} />
    </>
  );
}
