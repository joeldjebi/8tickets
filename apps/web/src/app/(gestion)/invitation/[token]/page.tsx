import type { Metadata } from 'next';
import { type Invitation, Rejoindre } from '@/gestion/MotDePasse';
import { read } from '@/lib/api';

// Le lien est un secret : il ne part pas vers les autres sites.
export const metadata: Metadata = { referrer: 'no-referrer' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <Rejoindre token={token} invitation={await read<Invitation>(`/invitations/${encodeURIComponent(token)}`)} />;
}
