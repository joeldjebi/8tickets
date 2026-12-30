import Link from 'next/link';
import { asUser, type BuyerList, type Choices, type EventList, type SaleList, type Stats } from '@/lib/api';
import { vers, versApi, type Valeurs } from './filtre';
import { Filtres, type Champ } from './Filtres';
import { francs, METHODS, nombre, plural } from './format';
import { Aboutis, Classement, Cles, Courbe, Heures, parMoyen, parNom } from './Graphiques';
import { Acheteurs, Fichiers, Pages, Ventes } from './Tableaux';
import { type ATraiter, Chiffre, Evenements, Palmares, Traiter } from './ui';

/** Écrans communs aux deux espaces. `admin` : le super admin ; `fixes` : ce que la page impose (un événement, une structure). */
interface Vue {
  admin: boolean;
  chemin: string;
  valeurs: Valeurs;
  fixes?: Valeurs;
}
const api = (admin: boolean) => `/${admin ? 'admin' : 'organizer'}/reports`;
export const choix = async (admin: boolean) => (await asUser<Choices>(`${api(admin)}/options`)) ?? { events: [], organizers: [] };
const MOYENS: Champ = { nom: 'moyen', titre: 'Moyen de paiement', tous: 'Tous les moyens', choix: [...Object.entries(METHODS), ['free', 'Sans paiement en ligne']] };
const Refus = ({ chemin }: { chemin: string }) => (
  <p className="rien">
    Ces filtres ne donnent rien de lisible. <Link href={chemin}>Tout effacer</Link>
  </p>
);

/** Listes « Organisateur » et « Événement », sauf ce que la page impose déjà. */
export function lieux(c: Choices, v: Valeurs, fixes: Valeurs): Champ[] {
  const org = fixes.organisateur ?? v.organisateur;
  const events = c.events.filter((e) => !org || e.orgId === org);
  return [
    ...(c.organizers.length > 1 && !fixes.organisateur && !fixes.evenement ? [{ nom: 'organisateur', titre: 'Organisateur', tous: 'Tous les organisateurs', choix: c.organizers.map((o): [string, string] => [o.id, o.name]) }] : []),
    ...(!fixes.evenement && events.length > 1 ? [{ nom: 'evenement', titre: 'Événement', tous: 'Tous les événements', choix: events.map((e): [string, string] => [e.id, e.name]) }] : []),
  ];
}
const garder = (v: Valeurs): Valeurs => (v.onglet ? { onglet: v.onglet } : {});

/** Chiffres et graphiques, avec leur période. */
/** `ensemble` : la page d'accueil de l'espace, avec ses cartes en plus et ce qui attend. */
export async function VueStats({ admin, chemin, valeurs: v, fixes = {}, periode = '30', ensemble, children }: Vue & { periode?: string; ensemble?: { cartes: React.ReactNode; traiter: ATraiter[] }; children?: React.ReactNode }) {
  const [s, c] = await Promise.all([asUser<Stats>(versApi(`${api(admin)}/stats`, { jours: periode, ...(v.du || v.au ? { jours: '' } : {}), ...v }, fixes)), choix(admin)]);
  const evenements = `/${admin ? 'admin' : 'organisateur'}/evenements`;
  return (
    <>
      <Filtres champs={lieux(c, v, fixes)} valeurs={v} garde={garder(v)} periode={periode} />
      {!s ? (
        <Refus chemin={vers(chemin, garder(v))} />
      ) : (
        <>
          <Cles stats={s} admin={admin} enPlus={ensemble?.cartes} />
          <Courbe stats={s} />
          {ensemble && (
            <div className="trio">
              <section className="carte bloc">
                <div className="tete">
                  <h2>Meilleurs événements</h2>
                  <Link href={evenements}>Tout voir</Link>
                </div>
                <Palmares lignes={s.events.map((e) => ({ ...e, href: `${evenements}/${e.id}/ventes` }))} />
              </section>
              <section className="carte bloc">
                <div className="tete">
                  <h2>{admin ? 'Meilleurs organisateurs' : 'Meilleures catégories'}</h2>
                  {admin && <Link href="/admin/organisateurs">Tout voir</Link>}
                </div>
                <Palmares lignes={admin ? s.organizers.map((o) => ({ ...o, href: `/admin/organisateurs/${o.id}` })) : s.categories} />
              </section>
              <Traiter lignes={ensemble.traiter} />
            </div>
          )}
          <div className="paire">
            {!ensemble && s.events.length > 0 && (
              <section className="carte bloc">
                <h2>Événements qui vendent le plus</h2>
                <Classement lignes={parNom(s.events, (id) => `${evenements}/${id}/ventes`)} />
              </section>
            )}
            {(!ensemble || admin) && (
              <section className="carte bloc">
                <h2>Catégories de billets</h2>
                <Classement lignes={parNom(s.categories)} />
              </section>
            )}
            <section className="carte bloc">
              <div className="tete">
                <h2>Moyens de paiement</h2>
                {admin && <Link href="/admin/parametres/paiements">Gérer les opérateurs</Link>}
              </div>
              <Classement lignes={parMoyen(s)} vide="Aucun paiement sur cette période." />
            </section>
            <section className="carte bloc">
              <h2>Commandes menées au bout</h2>
              <Aboutis orders={s.orders} />
            </section>
            {!ensemble && s.organizers.length > 1 && (
              <section className="carte bloc">
                <h2>Meilleurs organisateurs</h2>
                <Classement lignes={parNom(s.organizers, (id) => `/admin/organisateurs/${id}`)} />
              </section>
            )}
            <section className="carte bloc">
              <h2>Heures d’achat</h2>
              <Heures heures={s.hours} />
            </section>
            {children}
          </div>
        </>
      )}
    </>
  );
}

export async function VueVentes({ admin, chemin, valeurs: v, fixes = {} }: Vue) {
  const [r, c] = await Promise.all([asUser<SaleList>(versApi(`${api(admin)}/sales`, v, fixes)), choix(admin)]);
  const champs: Champ[] = [
    ...lieux(c, v, fixes),
    MOYENS,
    {
      nom: 'tri',
      titre: 'Trier',
      tous: 'Plus récentes d’abord',
      choix: [
        ['ancien', 'Plus anciennes d’abord'],
        ['montant', 'Plus gros montants'],
        ['places', 'Plus de billets'],
      ],
    },
  ];
  return (
    <>
      <Filtres champs={champs} valeurs={v} garde={{ ...garder(v), ...(v.client ? { client: v.client } : {}) }} periode="tout" chercher={admin ? 'Téléphone, e-mail, référence' : 'Numéro ou e-mail complet, référence'} />
      {v.client && (
        <p className="aide">
          Achats d’un seul client. <Link href={vers(chemin, garder(v))}>Voir toutes les ventes</Link>
        </p>
      )}
      {!r ? (
        <Refus chemin={vers(chemin, garder(v))} />
      ) : (
        <>
          <div className="chiffres">
            <Chiffre icone="ventes" nom="Ventes de billets" valeur={francs(r.totals.ticketsXof)} note={admin && r.totals.feesXof ? `Plus ${francs(r.totals.feesXof)} de frais` : 'Prix des billets'} />
            <Chiffre icone="valide" nom="Billets" valeur={nombre(r.totals.seats)} note={plural(r.totals.orders, 'commande', 'commandes')} />
            <Chiffre icone="argent" nom="Commission de 8Tickets" valeur={francs(r.totals.commissionXof)} note="Retenue sur les ventes" />
            <Chiffre icone="reversements" nom={admin ? 'Revient aux organisateurs' : 'Vous revient'} valeur={francs(r.totals.netXof)} note="Ventes moins commission" />
          </div>
          <section className="carte bloc">
            <div className="tete">
              <h2>Historique des ventes</h2>
              <Fichiers admin={admin} genre="ventes" valeurs={v} fixes={fixes} vide={!r.total} />
            </div>
            {r.list.length ? <Ventes list={r.list} admin={admin} evenement={!fixes.evenement} /> : <p className="rien">{r.total ? 'Cette page est vide.' : 'Aucune vente ne correspond.'}</p>}
            {r.total > 0 && <Pages {...r} chemin={chemin} valeurs={v} un="vente" plusieurs="ventes" />}
          </section>
        </>
      )}
    </>
  );
}

/** `achats` : la page où voir les achats d'un client. */
export async function VueAcheteurs({ admin, chemin, valeurs: v, fixes = {}, achats }: Vue & { achats: string }) {
  const [r, c] = await Promise.all([asUser<BuyerList>(versApi(`${api(admin)}/buyers`, v, fixes)), choix(admin)]);
  const champs: Champ[] = [
    ...lieux(c, v, fixes),
    MOYENS,
    {
      nom: 'tri',
      titre: 'Trier',
      tous: 'Meilleurs clients d’abord',
      choix: [
        ['recent', 'Derniers achats d’abord'],
        ['commandes', 'Plus de commandes'],
      ],
    },
  ];
  return (
    <>
      <Filtres champs={champs} valeurs={v} garde={garder(v)} periode="tout" chercher={admin ? 'Téléphone, e-mail, événement' : 'Numéro ou e-mail complet, événement'} />
      {!r ? (
        <Refus chemin={vers(chemin, garder(v))} />
      ) : (
        <>
          <div className="chiffres">
            <Chiffre icone="acheteurs" nom="Acheteurs" valeur={nombre(r.totals.buyers)} note="Un numéro compte une fois" />
            <Chiffre icone="actualiser" nom="Revenus plusieurs fois" valeur={nombre(r.totals.loyal)} part={r.totals.buyers ? r.totals.loyal / r.totals.buyers : 0} />
            <Chiffre icone="ventes" nom="Billets par acheteur" valeur={(r.totals.buyers ? r.totals.seats / r.totals.buyers : 0).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} note={plural(r.totals.seats, 'billet', 'billets')} />
            <Chiffre icone="argent" nom="Dépense par acheteur" valeur={francs(r.totals.buyers ? Math.round(r.totals.ticketsXof / r.totals.buyers) : 0)} note="Prix des billets" />
          </div>
          <section className="carte bloc">
            <div className="tete">
              <h2>Acheteurs</h2>
              <Fichiers admin={admin} genre="acheteurs" valeurs={v} fixes={fixes} vide={!r.total} />
            </div>
            {r.list.length ? <Acheteurs list={r.list} admin={admin} chemin={achats} /> : <p className="rien">{r.total ? 'Cette page est vide.' : 'Aucun acheteur ne correspond.'}</p>}
            {r.total > 0 && <Pages {...r} chemin={chemin} valeurs={v} un="acheteur" plusieurs="acheteurs" />}
          </section>
        </>
      )}
    </>
  );
}

const ETATS: [string, string, string][] = [
  ['', 'Tous', 'all'],
  ['submitted', 'À valider', 'submitted'],
  ['published', 'En ligne', 'published'],
  ['mine', 'Les miens', 'mine'],
  ['draft', 'Brouillons', 'draft'],
  ['rejected', 'À corriger', 'rejected'],
  ['past', 'Passés', 'past'],
  ['cancelled', 'Annulés', 'cancelled'],
];
export async function VueEvenements({ admin, chemin, valeurs: v, fixes = {} }: Vue) {
  const [r, c] = await Promise.all([asUser<EventList>(versApi(`${api(admin)}/events`, v, fixes)), choix(admin)]);
  // Le serveur n'envoie aucun montant à un assistant.
  const argent = r?.totals.revenueXof !== undefined;
  const types = [...new Set(c.events.map((e) => e.category))].sort((a, b) => a.localeCompare(b, 'fr'));
  const champs: Champ[] = [
    ...(c.organizers.length > 1 && !fixes.organisateur ? lieux(c, {}, fixes).slice(0, 1) : []),
    ...(types.length > 1 ? [{ nom: 'type', titre: 'Type', tous: 'Tous les types', choix: types.map((t): [string, string] => [t, t]) }] : []),
    {
      nom: 'tri',
      titre: 'Trier',
      tous: 'Date la plus proche',
      choix: [
        ...(argent ? [['ventes', 'Plus grosses ventes'] as [string, string]] : []),
        ['places', 'Plus de billets vendus'],
        ['recent', 'Créés récemment'],
        ['nom', 'Par nom'],
      ],
    },
  ];
  const vue = v.vue ?? '';
  return (
    <>
      {r && (
        <nav className="filtres" aria-label="Filtrer par état">
          {ETATS.filter(([cle, , n]) => !cle || cle === vue || (r.counts[n] > 0 && (cle !== 'mine' || (admin && !fixes.organisateur))) || (cle === 'submitted' && admin && !fixes.organisateur)).map(([cle, texte, n]) => (
            <Link key={cle} href={vers(chemin, v, { vue: cle })} aria-current={cle === vue ? 'true' : undefined} scroll={false}>
              {texte} <small>{nombre(r.counts[n])}</small>
            </Link>
          ))}
        </nav>
      )}
      <Filtres champs={champs} valeurs={v} garde={{ ...garder(v), ...(vue && { vue }) }} chercher="Nom, salle ou commune" />
      {!r ? (
        <Refus chemin={vers(chemin, garder(v))} />
      ) : (
        <>
          <div className={`chiffres${argent ? '' : ' deux'}`}>
            <Chiffre icone="evenements" nom="Événements" valeur={nombre(r.totals.events)} note={plural(r.list.filter((e) => e.status === 'published' && !e.past).length, 'en ligne', 'en ligne')} />
            <Chiffre icone="valide" nom="Places vendues" valeur={nombre(r.totals.sold)} note={`sur ${nombre(r.totals.room)}`} part={r.totals.room ? r.totals.sold / r.totals.room : 0} />
            {argent && <Chiffre icone="ventes" nom="Ventes" valeur={francs(r.totals.revenueXof)} note="Hors frais de service" />}
            {argent && <Chiffre icone="argent" nom={admin ? 'Commission de 8Tickets' : 'Vous revient'} valeur={francs(admin ? r.totals.commissionXof : r.totals.netXof)} note={admin ? 'Retenue sur les ventes' : 'Ventes moins commission'} />}
          </div>
          <section className="carte bloc">
            <div className="tete">
              <h2>Événements</h2>
              {argent && <Fichiers admin={admin} genre="evenements" valeurs={v} fixes={fixes} vide={!r.list.length} />}
            </div>
            {r.list.length ? <Evenements events={r.list} base={`/${admin ? 'admin' : 'organisateur'}/evenements`} owner={admin && !fixes.organisateur} /> : <p className="rien">{vue === 'submitted' ? 'Rien à valider pour le moment.' : 'Aucun événement ne correspond.'}</p>}
          </section>
        </>
      )}
    </>
  );
}

/** Onglets d'une fiche ; les filtres d'un onglet ne passent pas à l'autre. */
export const Onglets = ({ chemin, actif, liste }: { chemin: string; actif: string; liste: [string, string, number?][] }) => (
  <nav className="onglets" aria-label="Sections">
    {liste.map(([cle, texte, n]) => (
      <Link key={cle} href={`${chemin}${chemin.includes('?') ? '&' : '?'}onglet=${cle}`} aria-current={cle === actif ? 'page' : undefined} scroll={false}>
        {texte}
        {n !== undefined && <small>{nombre(n)}</small>}
      </Link>
    ))}
  </nav>
);
