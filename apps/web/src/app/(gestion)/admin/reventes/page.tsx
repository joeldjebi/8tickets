import Link from 'next/link';
import { redirect } from 'next/navigation';
import { lire, type Recherche } from '@/gestion/filtre';
import { francs, nombre } from '@/gestion/format';
import { ListeReventes } from '@/gestion/Reventes';
import type { EtatRevente, Reventes } from '@/gestion/types-reventes';
import { Chiffre, Titre } from '@/gestion/ui';
import { Onglets } from '@/gestion/Vues';
import { asUser, requireRole } from '@/lib/api';

const REGLES = '/admin/parametres/revente';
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
  // Ancienne adresse des règles.
  if (agir && onglet === 'regles') redirect(REGLES);
  const d = (await asUser<Reventes>('/admin/resales'))!;
  const vue = (Object.hasOwn(VUES, onglet) ? onglet : 'confirmer') as Vue;
  const de = (v: Vue) => d.list.filter((r) => VUES[v][1].includes(r.status));
  return (
    <>
      <Titre
        titre="Reventes"
        action={
          agir && (
            <Link className="btn cl" href={REGLES}>
              Modifier les règles
            </Link>
          )
        }
      >
        Un client ne peut plus venir, ou une assurance l’a déjà remboursé : le billet est remis en vente.{d.rules.manual && ' Rien n’est public sans votre accord.'}
      </Titre>
      {!d.rules.on && <p className="avis">La revente est désactivée.{agir && ' Pour l’activer, touchez « Modifier les règles ».'}</p>}
      <Onglets
        chemin="/admin/reventes"
        actif={vue}
        liste={(Object.keys(VUES) as Vue[]).map((v): [string, string, number?] => [v, VUES[v][0], v === 'fin' ? undefined : d.totals[({ confirmer: 'requested', vente: 'listed', vendues: 'sold' } as const)[v]]])}
      />
      <div className="chiffres trois">
        <Chiffre nom="Billets revendus" valeur={nombre(d.totals.sold)} />
        <Chiffre nom="Frais de revente gagnés" valeur={francs(d.totals.earnedXof)} note="Avant les frais de votre opérateur" />
        <Chiffre nom="À envoyer aux clients" valeur={francs(d.totals.toPayXof)} note="Dans « Remboursements »" />
      </div>
      <section className="carte bloc">
        <h2>{VUES[vue][0]}</h2>
        {vue === 'confirmer' && d.rules.soldOutOnly && de(vue).some((r) => r.insurer) && <p className="avis">Proposé aux acheteurs seulement quand la catégorie est complète : l’organisateur vend d’abord ses places.</p>}
        <ListeReventes key={vue} vue={vue} liste={de(vue)} agir={agir} />
      </section>
    </>
  );
}
