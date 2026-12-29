import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RetourApp } from '@/porte/RetourApp';

export const metadata: Metadata = { title: 'Paiement | 8Tickets', robots: { index: false } };

/** /retour-app/<jeton>/<paiement> : fin d'un paiement lancé depuis l'app, mais terminé dans le navigateur. */
export default async function Page({ params }: { params: Promise<{ chemin: string[] }> }) {
  const [token, , ...reste] = (await params).chemin;
  if (reste.length || !/^[\w-]{10,60}$/.test(token)) notFound();
  return <RetourApp token={token} />;
}
