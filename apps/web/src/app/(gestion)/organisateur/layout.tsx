import { ROLES } from '@/gestion/format';
import { organizerLinks } from '@/gestion/links';
import { Sidebar } from '@/gestion/Sidebar';
import { requireRole } from '@/lib/api';

export default async function Layout({ children }: { children: React.ReactNode }) {
  const me = await requireRole('organizer', 'assistant', 'accountant');
  return (
    <div className="bo">
      <Sidebar name={me.organization ?? me.name} role={me.access === 'owner' ? 'Organisateur' : ROLES[me.access]} email={me.email} compte="/organisateur/compte" links={organizerLinks(me)} />
      <main>{children}</main>
    </div>
  );
}
