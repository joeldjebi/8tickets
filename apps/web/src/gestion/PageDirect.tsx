import { notFound } from 'next/navigation';
import { asUser } from '@/lib/api';
import { Direct, type Vivant } from './Direct';
import { hour, shortDay } from './format';
import { Titre } from './ui';

/** L'écran du jour J, le même pour l'organisateur et le super admin. */
export async function PageDirect({ id, admin }: { id: string; admin: boolean }) {
  const chemin = `/${admin ? 'admin' : 'organizer'}/events/${encodeURIComponent(id)}/live`;
  const v = await asUser<Vivant>(chemin);
  if (!v) notFound();
  return (
    <>
      <Titre titre="Entrées en direct" retour={[`/${admin ? 'admin' : 'organisateur'}/evenements/${id}`, v.event.title]}>
        {`${v.event.venueName}, ${shortDay(v.event.startsAt)}. Portes à ${hour(v.event.doorsAt)}, début à ${hour(v.event.startsAt)}.`}
      </Titre>
      <Direct chemin={chemin} initial={v} />
    </>
  );
}
