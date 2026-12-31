import { lire, vers, type Recherche } from '@/gestion/filtre';
import { francs } from '@/gestion/format';
import { Icon } from '@/gestion/ico';
import { Remboursements, type Refunds } from '@/gestion/Remboursements';
import { Titre } from '@/gestion/ui';
import { Onglets } from '@/gestion/Vues';
import { asUser, requireRole } from '@/lib/api';
import Link from 'next/link';

const CHEMIN = '/admin/remboursements';

export default async function Page({ searchParams }: { searchParams: Recherche }) {
  const me = await requireRole('super_admin', 'accountant');
  const { onglet, evenement } = await lire(searchParams);
  const filtre = evenement ? `&event=${encodeURIComponent(evenement)}` : '';
  const [due, done] = await Promise.all([asUser<Refunds>(`/admin/payments/refunds?view=due${filtre}`), asUser<Refunds>(`/admin/payments/refunds?view=done${filtre}`)]);
  const faits = onglet === 'faits';
  const r = (faits ? done : due) ?? { list: [], count: 0, amountXof: 0 };
  const fichier = (format: string) => `/api/admin/payments/refunds/export?view=${faits ? 'done' : 'due'}&format=${format}${filtre}`;
  return (
    <>
      <Titre titre="Remboursements">Événements annulés, billets revendus ou remboursés par une assurance, paiements en plusieurs fois arrêtés, et paiements arrivés trop tard, en double ou inexacts. Rendez l’argent chez le prestataire, puis notez-le ici : le client le voit sur sa page.</Titre>
      <Onglets
        chemin={evenement ? vers(CHEMIN, { evenement }) : CHEMIN}
        actif={faits ? 'faits' : 'afaire'}
        liste={[
          ['afaire', 'À faire', due?.count ?? 0],
          ['faits', 'Faits', done?.count ?? 0],
        ]}
      />
      {evenement && (
        <p className="aide">
          Seulement {r.list[0] ? `« ${r.list[0].event} »` : 'cet événement'}. <Link href={vers(CHEMIN, { onglet: onglet ?? '' })}>Voir tous les remboursements</Link>
        </p>
      )}
      <section className="carte bloc">
        <div className="tete">
          <h2>
            {faits ? 'Déjà rendus' : 'À rendre'} <small>{r.count ? francs(r.amountXof) : ''}</small>
          </h2>
          {r.count > 0 && (
            <div className="fichiers" role="group" aria-label="Exporter le tableau">
              <a href={fichier('xlsx')} download>
                <Icon name="fichier" />
                Excel
              </a>
              <a href={fichier('csv')} download>
                <Icon name="fichier" />
                CSV
              </a>
            </div>
          )}
        </div>
        <Remboursements key={faits ? 'faits' : 'afaire'} refunds={r} faits={faits} defaire={me.role === 'super_admin'} />
      </section>
    </>
  );
}
