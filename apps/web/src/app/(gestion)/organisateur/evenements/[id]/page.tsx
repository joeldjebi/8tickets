import { notFound } from 'next/navigation';
import { Fiche } from '@/gestion/Fiche';
import { lire, type Recherche } from '@/gestion/filtre';
import type { ReventeEvenement } from '@/gestion/types-reventes';
import type { TranchesEvenement } from '@/gestion/types-tranches';
import { asUser, requireRole, type EventSummary, type ManagedEvent, type Venue } from '@/lib/api';

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Recherche }) {
  const me = await requireRole('organizer', 'assistant', 'accountant');
  const event = await asUser<ManagedEvent>(`/organizer/events/${encodeURIComponent((await params).id)}`);
  if (!event) notFound();
  // Le catalogue ne sert qu'au formulaire.
  const lecture = me.access === 'accountant';
  const editable = !lecture && ['draft', 'rejected'].includes(event.status);
  const halls = editable ? ((await asUser<Venue[]>('/halls')) ?? []) : [];
  const bilan = event.status === 'cancelled' && me.access !== 'assistant' ? ((await asUser<EventSummary>(`/organizer/reports/events/${event.id}`)) ?? undefined) : undefined;
  // Pour dire « ajoutez vos agents » à ceux qui peuvent le faire.
  const acces = !lecture && event.status === 'published' ? await asUser<{ gates: unknown[] }>(`/organizer/events/${event.id}/gates`) : null;
  const { onglet } = await lire(searchParams);
  const tranches = onglet === 'tranches' ? ((await asUser<TranchesEvenement>(`/organizer/events/${event.id}/instalments`)) ?? undefined) : undefined;
  const revente = onglet === 'revente' ? ((await asUser<ReventeEvenement>(`/organizer/events/${event.id}/resale`)) ?? undefined) : undefined;
  return <Fiche revente={revente} tranches={tranches} agents={acces?.gates.length} now={new Date().getTime()} lecture={lecture} bilan={bilan} onglet={onglet} halls={halls} event={event} owner={!lecture} base="/organisateur/evenements" />;
}
