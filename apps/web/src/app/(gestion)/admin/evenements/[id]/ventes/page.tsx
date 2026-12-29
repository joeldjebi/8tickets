import type { Recherche } from '@/gestion/filtre';
import { Suivi } from '@/gestion/Suivi';
import { requireRole } from '@/lib/api';

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Recherche }) {
  await requireRole('super_admin', 'accountant');
  return <Suivi id={(await params).id} admin recherche={searchParams} />;
}
