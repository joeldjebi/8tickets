import Link from 'next/link';
import { HallRequests } from '@/gestion/HallRequests';
import { plural } from '@/gestion/format';
import { PlanSalle } from '@/gestion/PlanSalle';
import { Creer, Titre } from '@/gestion/ui';
import { asUser, requireRole, type Venue, type VenueRequest } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Promise<{ masquees?: string }> }) {
  await requireRole('super_admin');
  const cachees = (await searchParams).masquees !== undefined;
  const { halls: toutes, requests } = (await asUser<{ halls: Venue[]; requests: VenueRequest[] }>('/admin/halls'))!;
  const halls = toutes.filter((h) => h.hidden === cachees);
  const nb = toutes.filter((h) => h.hidden).length;
  return (
    <>
      <Titre titre="Salles" action={<Creer href="/admin/salles/nouvelle">Ajouter une salle</Creer>} />
      {!cachees && requests.length > 0 && <HallRequests requests={requests} />}
      {(nb > 0 || cachees) && (
        <nav className="filtres" aria-label="Salles">
          <Link href="/admin/salles" aria-current={cachees ? undefined : 'page'}>
            En service <small>{toutes.length - nb}</small>
          </Link>
          <Link href="/admin/salles?masquees" aria-current={cachees ? 'page' : undefined}>
            Masquées <small>{nb}</small>
          </Link>
        </nav>
      )}
      {halls.length === 0 && <p className="rien">Aucune salle ici.</p>}
      <ul className="vignettes halls">
        {halls.map((h) => {
          const jumelles = halls.filter((x) => x.id !== h.id && x.building === h.building);
          return (
            <li key={h.id}>
              <div className="cadre">
                <PlanSalle plan={h.plan} />
              </div>
              <div>
                <Link href={`/admin/salles/${h.id}`}>{h.name}</Link>
                <small>{h.commune}</small>
                {jumelles.length > 0 && <small>Même bâtiment : {jumelles.map((x) => x.name).join(', ')}</small>}
              </div>
              <div className="pied">
                <span>
                  <b>{plural(h.seated + h.standing, 'place', 'places')}</b>, {plural(h.events ?? 0, 'événement', 'événements')}
                </span>
                <span className={`etat ${h.confirmed ? 'published' : 'submitted'}`}>{h.confirmed ? 'Vérifié' : 'À confirmer'}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
