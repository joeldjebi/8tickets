import '@/gestion/confort.css';
import { insurerLinks } from '@/gestion/links';
import { Sidebar } from '@/gestion/Sidebar';
import type { AccueilAssurance } from '@/gestion/types-assurances';
import { asUser, requireRole } from '@/lib/api';

export default async function Layout({ children }: { children: React.ReactNode }) {
  const me = await requireRole('insurer', 'assistant');
  const d = await asUser<AccueilAssurance>('/insurer/overview');
  return (
    <div className="bo">
      <Sidebar name={me.organization ?? me.name} role="Assurance" email={me.email} compte="/assurance/compte" links={insurerLinks(me, d?.totals.open ?? 0)} />
      <main>{children}</main>
    </div>
  );
}
