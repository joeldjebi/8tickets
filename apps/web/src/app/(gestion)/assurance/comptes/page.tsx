import { DetailComptes, Mouvements } from '@/gestion/ComptesAssurance';
import { francs } from '@/gestion/format';
import type { Argent } from '@/gestion/types-assurances';
import { Chiffre, Titre } from '@/gestion/ui';
import { asUser, requireRole } from '@/lib/api';

export default async function Page() {
  await requireRole('insurer');
  const a = (await asUser<Argent>('/insurer/money'))!;
  const { keptXof, dueXof } = a.accounts;
  return (
    <>
      <Titre titre="Mes comptes">8Tickets garde votre argent, rembourse vos clients avec, et vous verse le reste.</Titre>
      <div className="chiffres trois">
        <Chiffre nom="Gardé pour vous" valeur={francs(keptXof)} />
        <Chiffre nom="À rembourser aux clients" valeur={francs(dueXof)} />
        <Chiffre nom={dueXof > keptXof ? 'À envoyer à 8Tickets' : 'Reste pour vous'} valeur={francs(Math.abs(keptXof - dueXof))} />
      </div>
      <DetailComptes c={a.accounts} sa={false} />
      <Mouvements argent={a} sa={false} />
    </>
  );
}
