import type { Metadata } from 'next';
import { ClePartenaire, type LienCle } from '@/gestion/ClePartenaire';
import { read } from '@/lib/api';

// Le lien est un secret : il ne part pas vers les autres sites.
export const metadata: Metadata = { title: 'Votre clé | 8Tickets', referrer: 'no-referrer' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ClePartenaire token={token} lien={await read<LienCle>(`/partner-links/${encodeURIComponent(token)}`)} />;
}
