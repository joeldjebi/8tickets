import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { isSignedIn, publicEvents, read, type Order, type PayOptions, type PublicEvent } from '@/lib/api';
import { shell } from '@/site/shell';
import { Site } from '@/site/Site';

type Props = { params: Promise<{ chemin?: string[] }> };

const load = cache(async (path: string) => {
  const [events, options] = await Promise.all([publicEvents(), read<PayOptions>('/payments/options')]);
  const base = { options: options!, order: undefined as Order | undefined };
  if (!path) return { ...base, events, page: 'accueil', event: undefined };
  const [root, slug, sub, ...rest] = path.split('/');
  // /commande/<jeton>, ou /commande/<jeton>/<paiement> au retour du prestataire.
  if (root === 'commande' && slug && !rest.length) {
    const order = await read<Order>(`/orders/${encodeURIComponent(slug)}`);
    if (!order) notFound();
    let event = events.find((e) => e.slug === order.event);
    if (!event) {
      // Événement commencé : il n'est plus à l'affiche, mais le billet doit s'ouvrir.
      event = (await read<PublicEvent>(`/events/${order.event}`)) ?? undefined;
      if (!event) notFound();
      events.push(event);
    }
    return { ...base, order, events, page: 'paiement', event };
  }
  // Affiche essayée dans le navigateur : elle n'existe plus après un rechargement.
  if (root === 'evenement' && slug === 'essai') redirect('/');
  let event = events.find((e) => e.slug === slug);
  if (root === 'evenement' && slug && !event && !sub) {
    // Annulé, il n'est plus à l'affiche, mais son lien doit le dire.
    const gone = await read<PublicEvent>(`/events/${encodeURIComponent(slug)}`);
    if (gone?.cancelled) events.push((event = gone));
  }
  if (root !== 'evenement' || !event || rest.length || (sub && sub !== 'places')) notFound();
  return { ...base, events, page: sub ?? 'evenement', event };
});
const open = async ({ params }: Props) => load(((await params).chemin ?? []).join('/'));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { event, page } = await open(props);
  if (!event) return {};
  return {
    title: `${event.cancelled ? 'Annulé : ' : ''}${event.title} | 8Tickets`,
    description: event.description,
    alternates: { canonical: `/evenement/${event.slug}` },
    robots: page === 'evenement' && !event.cancelled ? undefined : { index: false },
    openGraph: { title: event.title, description: event.description, images: [`/api/covers/${event.coverFile}`] },
  };
}

export default async function Page(props: Props) {
  const [{ events, page, event, options, order }, connecte] = await Promise.all([open(props), isSignedIn()]);
  if (!events.length)
    return (
      <main style={{ minHeight: '100svh', display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 28, padding: 24, textAlign: 'center', background: '#E31837', color: '#fff' }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/nom.png" alt="8Tickets, le maestro de la billetterie" width={1400} height={362} style={{ width: 'min(80vw,700px)', height: 'auto' }} />
        <p style={{ fontSize: 20 }}>Les premiers événements arrivent bientôt.</p>
      </main>
    );
  return <Site html={shell(page, events, options.methods.map((m) => m.name), event, connecte)} data={{ events, options, order }} />;
}
