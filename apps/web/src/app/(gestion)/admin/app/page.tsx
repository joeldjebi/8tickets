import { CourbeApp } from '@/gestion/Colonnes';
import { lire, versApi, type Recherche } from '@/gestion/filtre';
import { Filtres } from '@/gestion/Filtres';
import { nombre, shortDay } from '@/gestion/format';
import type { Versions } from '@/gestion/types-app';
import { VersionsApp } from '@/gestion/VersionsApp';
import { Onglets } from '@/gestion/Vues';
import { Chiffre, Titre } from '@/gestion/ui';
import { asUser, requireRole, type Installs } from '@/lib/api';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const v = await lire(searchParams);
  const onglets = me.role === 'super_admin' && (
    <Onglets
      chemin="/admin/app"
      actif={v.onglet === 'versions' ? 'versions' : 'installations'}
      liste={[
        ['installations', 'Installations'],
        ['versions', 'Mises à jour'],
      ]}
    />
  );
  if (onglets && v.onglet === 'versions') {
    const versions = await asUser<Versions>('/admin/app/releases');
    return (
      <>
        <Titre titre="App mobile">Dites aux clients qu’une nouvelle version de l’app les attend.</Titre>
        {onglets}
        {versions && <VersionsApp {...versions} />}
      </>
    );
  }
  const r = await asUser<Installs>(versApi('/admin/reports/installs', { ...(v.du || v.au ? {} : { jours: '30' }), ...v }));
  const part = (n: number) => (r?.totals.total ? n / r.totals.total : 0);
  return (
    <>
      <Titre titre="App mobile">Combien de téléphones ont installé l’app 8Tickets.</Titre>
      {onglets}
      <Filtres valeurs={v} periode="30" />
      {!r ? (
        <p className="rien">Entrez une période valable.</p>
      ) : (
        <>
          <div className="chiffres">
            <Chiffre icone="mobile" nom="Installations" valeur={nombre(r.totals.total)} note={r.previous ? `${nombre(r.previous.total)} sur la période d’avant` : 'Depuis le début'} />
            <Chiffre icone="mobile" nom="iPhone" valeur={nombre(r.totals.ios)} part={part(r.totals.ios)} />
            <Chiffre icone="mobile" nom="Android" valeur={nombre(r.totals.android)} part={part(r.totals.android)} />
            <Chiffre icone="historique" nom="Depuis le début" valeur={nombre(r.all)} note="Toutes périodes" />
          </div>
          <section className="carte bloc">
            <div className="tete">
              <h2>
                Installations {r.step === 'month' ? 'par mois' : 'par jour'}{' '}
                <small>
                  du {shortDay(r.from)} au {shortDay(r.to)}
                </small>
              </h2>
            </div>
            <CourbeApp serie={r.series} pas={r.step} />
          </section>
          <p className="aide">Une installation est comptée à la première ouverture de l’app, avec Internet. Le nombre peut donc différer de celui d’Apple et de Google, qui comptent aussi les téléchargements jamais ouverts. Aucune information sur la personne n’est gardée.</p>
        </>
      )}
    </>
  );
}
