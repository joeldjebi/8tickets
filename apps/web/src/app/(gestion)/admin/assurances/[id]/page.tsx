import { notFound } from 'next/navigation';
import { AccordAssurance, EtatAssurance, MouvementAssurance } from '@/gestion/Assurances';
import { DetailComptes, Mouvements } from '@/gestion/ComptesAssurance';
import { lire, type Recherche } from '@/gestion/filtre';
import type { Argent, Assurances } from '@/gestion/types-assurances';
import { Titre } from '@/gestion/ui';
import { Onglets } from '@/gestion/Vues';
import { asUser, requireRole } from '@/lib/api';

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Recherche }) {
  await requireRole('super_admin');
  const { id } = await params;
  const { onglet, envoi } = await lire(searchParams);
  const c = (await asUser<Assurances>('/admin/insurance'))!.list.find((x) => x.id === id);
  if (!c) notFound();
  const argent = onglet === 'argent' ? (await asUser<Argent>(`/admin/insurers/${id}/money`))! : null;
  return (
    <>
      <Titre titre={c.name} retour={['/admin/assurances', 'Assurances']}>
        {c.email}
      </Titre>
      <Onglets
        chemin={`/admin/assurances/${id}`}
        actif={argent ? 'argent' : 'accord'}
        liste={[
          ['accord', 'Accord'],
          ['argent', 'Argent'],
        ]}
      />
      {argent ? (
        <>
          <DetailComptes c={argent.accounts} sa />
          <MouvementAssurance argent={argent} />
          <Mouvements argent={argent} sa />
        </>
      ) : (
        <>
          <EtatAssurance c={c} envoi={envoi} />
          <AccordAssurance a={c} />
        </>
      )}
    </>
  );
}
