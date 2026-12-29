import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { read } from '@/lib/api';
import { PageAvis, type Avis } from '@/porte/PageAvis';

export const metadata: Metadata = { title: 'Votre avis | 8Tickets' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const token = encodeURIComponent((await params).token);
  const avis = await read<Avis>(`/orders/${token}/review`);
  if (!avis) notFound();
  return <PageAvis token={token} initial={avis} />;
}
