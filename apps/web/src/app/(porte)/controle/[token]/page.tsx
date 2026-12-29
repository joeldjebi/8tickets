import type { Metadata } from 'next';
import { PageControle } from '@/porte/PageControle';

export const metadata: Metadata = { title: 'Contrôle des billets | 8Tickets' };

/** Rien n'est lu ici : la page doit s'ouvrir sans réseau, le téléphone a sa propre liste. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <PageControle token={(await params).token} />;
}
