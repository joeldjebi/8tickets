import { notFound } from 'next/navigation';
import { asUser, type EventSummary } from '@/lib/api';
import { lire, type Recherche } from './filtre';
import { francs, nombre, plural } from './format';
import { taux } from './Tableaux';
import { Chiffre, Etat, Titre } from './ui';
import { Onglets, VueAcheteurs, VueStats, VueVentes } from './Vues';

/** Suivi d'un événement, le même pour le super admin et l'organisateur : argent, graphiques, achats, acheteurs. */
export async function Suivi({ id: brut, admin, recherche }: { id: string; admin: boolean; recherche: Recherche }) {
  const id = encodeURIComponent(brut);
  const base = `/${admin ? 'admin' : 'organisateur'}/evenements/${id}`;
  const chemin = `${base}/ventes`;
  const [s, v] = await Promise.all([asUser<EventSummary>(admin ? `/admin/events/${id}/summary` : `/organizer/reports/events/${id}`), lire(recherche)]);
  if (!s) notFound();
  // Une recherche sans onglet vise l'historique des achats.
  const onglet = ['ventes', 'acheteurs', 'chiffres'].includes(v.onglet) ? v.onglet : v.q ? 'ventes' : 'chiffres';
  const vue = { admin, chemin, valeurs: { ...v, onglet }, fixes: { evenement: brut } };
  return (
    <>
      <Titre titre={s.event.title} retour={[base, 'Retour à l’événement']} etat={<Etat status={s.event.status} startsAt={s.event.startsAt} salesOpen={s.event.salesOpen} />} />
      <Onglets
        chemin={chemin}
        actif={onglet}
        liste={[
          ['chiffres', 'Vue d’ensemble'],
          ['ventes', 'Ventes', s.orders],
          ['acheteurs', 'Acheteurs'],
        ]}
      />
      {onglet === 'ventes' && <VueVentes {...vue} />}
      {onglet === 'acheteurs' && <VueAcheteurs {...vue} achats={`${chemin}?onglet=ventes`} />}
      {onglet === 'chiffres' && (
        <>
          <VueStats {...vue} periode="tout">
            <section className="carte bloc">
              <h2>Depuis le début</h2>
              <dl className="fiche-infos">
                <dt>{admin ? 'Revient à l’organisateur' : 'Vous revient'}</dt>
                <dd>{francs(s.netXof)}</dd>
                <dt>Commission de 8Tickets</dt>
                <dd>
                  {francs(s.commissionXof)} <small>taux actuel : {taux(s.event.rateBp)}</small>
                </dd>
                <dt>Commandes en cours de paiement</dt>
                <dd>{nombre(s.waiting)}</dd>
                <dt>Commandes gratuites</dt>
                <dd>{nombre(s.freeOrders)}</dd>
                <dt>Remboursements à faire</dt>
                <dd>{s.refundCount ? `${nombre(s.refundCount)}, ${francs(s.refundXof)}` : 'Aucun'}</dd>
              </dl>
            </section>
            <section className="carte bloc">
              <h2>Entrées le jour J</h2>
              <div className="chiffres un">
                <Chiffre icone="porte" nom="Billets entrés" valeur={`${nombre(s.entered)} sur ${nombre(s.seats)}`} note={s.entered ? plural(s.seats - s.entered, 'billet pas encore présenté', 'billets pas encore présentés') : 'Le contrôle n’a pas commencé'} part={s.seats ? s.entered / s.seats : 0} />
              </div>
            </section>
          </VueStats>
        </>
      )}
    </>
  );
}
