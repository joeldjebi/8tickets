import { Sidebar } from '@/gestion/Sidebar';
import { ROLES } from '@/gestion/format';
import { adminLinks } from '@/gestion/links';
import { asUser, requireRole, type ManagedEvent } from '@/lib/api';

export default async function Layout({ children }: { children: React.ReactNode }) {
  const me = await requireRole('admin', 'assistant', 'accountant');
  const events = (await asUser<ManagedEvent[]>('/admin/events')) ?? [];
  return (
    <div className="bo">
      <Sidebar name={me.name} role={me.access === 'owner' ? 'Super admin' : ROLES[me.access]} email={me.email} compte="/admin/compte" links={adminLinks(me, events.filter((e) => e.status === 'submitted').length)} />
      <main>{children}</main>
    </div>
  );
}
