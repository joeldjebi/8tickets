import { PageDirect } from '@/gestion/PageDirect';
import { requireRole } from '@/lib/api';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireRole('super_admin');
  return <PageDirect id={(await params).id} admin={true} />;
}
