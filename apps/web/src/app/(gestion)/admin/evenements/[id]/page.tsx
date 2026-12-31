import { notFound } from 'next/navigation';
import { Fiche } from '@/gestion/Fiche';
import { lire, type Recherche } from '@/gestion/filtre';
import type { Settings } from '@/gestion/PaymentSettings';
import type { AssuranceEvenement } from '@/gestion/types-assurances';
import type { ReventeEvenement } from '@/gestion/types-reventes';
import type { TranchesEvenement } from '@/gestion/types-tranches';
import { asUser, requireRole, type EventSummary, type ManagedEvent, type Protection, type Venue } from '@/lib/api';

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Recherche }) {
  const me = await requireRole('admin', 'assistant', 'accountant');
  const event = await asUser<ManagedEvent>(`/admin/events/${encodeURIComponent((await params).id)}`);
  if (!event) notFound();
  // Le catalogue ne sert qu'au formulaire.
  const editable = event.mine && ['draft', 'rejected'].includes(event.status);
  const halls = editable ? ((await asUser<Venue[]>('/halls')) ?? []) : [];
  const email = me.role === 'super_admin' ? (await asUser<Settings>('/admin/payments'))?.emailRequired : undefined;
  const defaultRate = me.role === 'super_admin' ? (await asUser<{ percent: number }>('/admin/commission'))?.percent : undefined;
  const freeGeneral = me.role === 'super_admin' ? (await asUser<{ max: number }>('/admin/free-tickets'))?.max : undefined;
  const promosGeneral = me.role === 'super_admin' ? (await asUser<{ allowed: boolean }>('/admin/promos'))?.allowed : undefined;
  const protection = me.role === 'super_admin' ? ((await asUser<Protection>('/admin/protection')) ?? undefined) : undefined;
  const bilan = event.status === 'cancelled' && me.access !== 'assistant' ? ((await asUser<EventSummary>(`/admin/events/${event.id}/summary`)) ?? undefined) : undefined;
  // Pour dire « ajoutez vos agents » à ceux qui peuvent le faire.
  const acces = event.mine && me.access !== 'accountant' && event.status === 'published' ? await asUser<{ gates: unknown[] }>(`/organizer/events/${event.id}/gates`) : null;
  const { onglet } = await lire(searchParams);
  const tranches = onglet === 'tranches' ? ((await asUser<TranchesEvenement>(`/organizer/events/${event.id}/instalments`)) ?? undefined) : undefined;
  const revente = onglet === 'revente' ? ((await asUser<ReventeEvenement>(`/organizer/events/${event.id}/resale`)) ?? undefined) : undefined;
  const assurance = onglet === 'assurance' && me.role === 'super_admin' ? ((await asUser<AssuranceEvenement>(`/admin/events/${event.id}/insurance`)) ?? undefined) : undefined;
  return <Fiche assurance={assurance} revente={revente} tranches={tranches} agents={acces?.gates.length} now={new Date().getTime()} lecture={me.access === 'accountant'} bilan={bilan} onglet={onglet} protection={protection} email={email} defaultRate={defaultRate} freeGeneral={freeGeneral} promosGeneral={promosGeneral} halls={halls} event={event} owner={!!event.mine} direct base="/admin/evenements" />;
}
