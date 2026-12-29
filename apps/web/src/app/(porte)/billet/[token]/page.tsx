import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { read } from '@/lib/api';
import { PageBillet, type Billets } from '@/porte/PageBillet';

export const metadata: Metadata = { title: 'Votre billet | 8Tickets' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const token = encodeURIComponent((await params).token);
  const order = await read<{ status: string }>(`/orders/${token}`);
  if (!order) notFound();
  if (order.status !== 'paid') redirect(`/commande/${token}`);
  const billets = await read<Billets>(`/orders/${token}/tickets/screen`);
  if (!billets) notFound();
  return <PageBillet token={token} billets={billets} />;
}
