import { lire, type Recherche } from '@/gestion/filtre';
import { francs, nombre } from '@/gestion/format';
import { ReglesRevente } from '@/gestion/ReglesRevente';
import { ListeReventes } from '@/gestion/Reventes';
import type { EtatRevente, Reventes } from '@/gestion/types-reventes';
import { Chiffre, Titre } from '@/gestion/ui';
import { Onglets } from '@/gestion/Vues';
import { asUser, requireRole } from '@/lib/api';

type Vue = 'confirmer' | 'vente' | 'vendues' | 'fin';
const VUES: Record<Vue, [string, EtatRevente[]]> = {
  confirmer: ['À confirmer', ['requested']],
  vente: ['En vente', ['listed']],
  vendues: ['Vendues', ['sold']],
  fin: ['Refusées et terminées', ['refused', 'withdrawn', 'closed']],
};

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const agir = me.role === 'super_admin' && me.access !== 'accountant';
  const { onglet = '' } = await lire(searchParams);
  const d = (await asUser<Reventes>('/admin/resales'))!;
  const regles = agir && onglet === 'regles';
  const vue = (Object.hasOwn(VUES, onglet) ? onglet : 'confirmer') as Vue;
  const de = (v: Vue) => d.list.filter((r) => VUES[v][1].includes(r.status));
  return (
    <>
      <Titre titre="Reventes">Un client ne peut plus venir : il remet son billet en vente. Rien n’est public sans votre accord.</Titre>
      {!d.rules.on && !regles && (
        <p className="avis">
          La revente est désactivée.{agir && ' Pour l’activer, ouvrez « Règles » ci-dessous.'}
        </p>
      )}
      <Onglets
        chemin="/admin/reventes"
        actif={regles ? 'regles' : vue}
        liste={[...(Object.keys(VUES) as Vue[]).map((v): [string, string, number?] => [v, VUES[v][0], v === 'fin' ? undefined : d.totals[({ confirmer: 'requested', vente: 'listed', vendues: 'sold' } as const)[v]]]), ...(agir ? [['regles', 'Règles'] as [string, string]] : [])]}
      />
      {regles ? (
        <ReglesRevente regles={d.rules} />
      ) : (
        <>
          <div className="chiffres trois">
            <Chiffre nom="Billets revendus" valeur={nombre(d.totals.sold)} />
            <Chiffre nom="Frais de revente gagnés" valeur={francs(d.totals.earnedXof)} note="Avant les frais de votre opérateur" />
            <Chiffre nom="À envoyer aux clients" valeur={francs(d.totals.toPayXof)} note="Dans « Remboursements »" />
          </div>
          <section className="carte bloc">
            <h2>{VUES[vue][0]}</h2>
            <ListeReventes key={vue} vue={vue} liste={de(vue)} agir={agir} />
          </section>
        </>
      )}
    </>
  );
}
