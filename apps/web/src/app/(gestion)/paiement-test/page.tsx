import { TestPayment } from '@/gestion/TestPayment';

export default async function Page({ searchParams }: { searchParams: Promise<{ ref?: string; montant?: string }> }) {
  const { ref = '', montant = '0' } = await searchParams;
  return <TestPayment reference={String(ref)} amount={Number(montant) || 0} />;
}
