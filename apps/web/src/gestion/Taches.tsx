import Link from 'next/link';
import type { ManagedEvent } from '@/lib/api';
import { nombre, plural } from './format';
import { Icon, type ICONS } from './ico';

export interface Tache {
  cle: string;
  icone: keyof typeof ICONS;
  /** Ce que la personne veut faire, avec un verbe. */
  nom: string;
  aide: string;
  /** Page à part ; sinon la tâche s'ouvre dans la fiche. */
  page?: string;
}
export interface Rayon {
  titre: string;
  taches: Tache[];
}

const JOUR = 86_400_000;
/** Où en est l'événement : avant, le jour même (de 12 h avant les portes à 24 h après le début), ou après. */
export function moment(e: ManagedEvent, now: number) {
  if (now > Date.parse(e.startsAt) + JOUR) return 'apres';
  return now >= Date.parse(e.doorsAt) - JOUR / 2 ? 'jour' : 'avant';
}

/** Tout ce qu'on peut faire sur un événement déjà envoyé ou en ligne, selon qui regarde. */
export function rayons(e: ManagedEvent, { owner, sa, admin, lecture, quand }: { owner: boolean; sa: boolean; admin: boolean; lecture: boolean; quand: ReturnType<typeof moment> }): Rayon[] {
  const online = e.status === 'published';
  const mien = owner && online;
  /** Le super admin aide aussi à vendre les événements des autres. */
  const vend = mien || (sa && online);
  const argent = e.revenueXof !== undefined;
  const fini = quand === 'apres';
  const libre = e.plan.placement === 'libre';
  const oui = (si: boolean, t: Tache): Tache[] => (si ? [t] : []);
  return [
    {
      titre: 'Vendre',
      taches: [
        ...oui(argent && e.status !== 'submitted', { cle: 'ventes', icone: 'graphique', nom: 'Voir les ventes', aide: 'Combien de places vendues, à qui, pour combien', page: 'ventes' }),
        ...oui(vend, { cle: 'partage', icone: 'partage', nom: 'Partager l’événement', aide: 'Envoyer le lien sur WhatsApp ou Facebook' }),
        ...oui((mien || (sa && online)) && !fini, { cle: 'vente', icone: 'ventes', nom: e.salesOpen ? 'Arrêter la vente' : 'Ouvrir la vente', aide: e.salesOpen ? 'La vente est ouverte en ce moment' : 'La vente est fermée en ce moment' }),
        ...oui(vend && argent, { cle: 'promo', icone: 'reduction', nom: owner ? 'Faire une réduction' : 'Voir les réductions', aide: !e.promosOn ? '8Tickets ne le permet pas pour cet événement' : owner ? 'En francs, en pourcentage, ou 1 acheté 1 offert' : 'Les codes de l’organisateur, et les arrêter' }),
        ...oui(vend && argent, { cle: 'tranches', icone: 'argent', nom: 'Faire payer en plusieurs fois', aide: 'Le client paie son billet petit à petit' }),
        ...oui(vend && !fini, { cle: 'revente', icone: 'actualiser', nom: 'Laisser les clients revendre', aide: e.resale ? 'La revente est ouverte' : 'Pour ceux qui ne peuvent plus venir' }),
        ...oui(vend, { cle: 'invites', icone: 'cadeau', nom: 'Inviter gratuitement', aide: 'Envoyer des billets offerts par e-mail' }),
        ...oui(vend && !libre, { cle: 'papier', icone: 'papier', nom: 'Vendre sur papier', aide: 'Imprimer des billets pour un kiosque' }),
      ],
    },
    {
      titre: 'Préparer l’entrée',
      taches: [
        ...oui(mien && !fini, { cle: 'entree', icone: 'equipe', nom: 'Ajouter les agents', aide: 'Les personnes qui scannent les billets' }),
        ...oui(mien && !fini, { cle: 'portes', icone: 'porte', nom: 'Choisir les portes', aide: 'Par où les clients entrent et sortent' }),
        ...oui(online && !lecture && (sa || !admin), { cle: 'direct', icone: 'valide', nom: 'Suivre les entrées', aide: 'Voir qui est entré, le jour de l’événement', page: 'direct' }),
      ],
    },
    {
      titre: 'Changer l’événement',
      taches: [
        ...oui(online && !lecture && !fini, { cle: 'modifier', icone: 'crayon', nom: owner || sa ? 'Modifier l’événement' : 'Retirer du site', aide: owner || sa ? 'La date, le titre, les prix ou l’affiche' : 'Renvoyer l’événement à l’organisateur' }),
        ...oui(owner && !!e.coverFile, { cle: 'dupliquer', icone: 'evenements', nom: 'Ajouter une date', aide: 'Refaire le même événement un autre jour', page: 'dupliquer' }),
        ...oui((mien || (sa && online)) && !fini, { cle: 'annuler', icone: 'fermer', nom: 'Annuler l’événement', aide: 'S’il n’aura pas lieu du tout' }),
      ],
    },
    {
      titre: 'Réglages de 8Tickets',
      taches: [
        ...oui(sa && e.status !== 'cancelled', { cle: 'argent', icone: 'argent', nom: 'Commission et plafond', aide: 'La part de 8Tickets, les billets sans commission, les réductions' }),
        ...oui(sa && e.status !== 'cancelled', { cle: 'billets', icone: 'securite', nom: 'Sécurité des billets', aide: 'QR code et e-mail du client' }),
        ...oui(sa && e.status !== 'cancelled', { cle: 'assurance', icone: 'valide', nom: 'Assurance des billets', aide: 'La proposer ou non pour cet événement' }),
        ...oui(sa && online && !fini, { cle: 'une', icone: 'avis', nom: 'Mettre à la une', aide: e.featured ? 'Il est à la une de l’app' : 'En haut de l’agenda de l’app' }),
      ],
    },
  ].filter((r) => r.taches.length) as Rayon[];
}

const lien = (chemin: string, t: Tache) => (t.page ? `${chemin}/${t.page}` : `${chemin}?onglet=${t.cle}`);

export const Rayons = ({ chemin, liste }: { chemin: string; liste: Rayon[] }) => (
  <div className="rayons">
    <h2>Que voulez-vous faire ?</h2>
    {liste.map((r) => (
      <section key={r.titre}>
        <h3>{r.titre}</h3>
        <ul>
          {r.taches.map((t) => (
            <li key={t.cle}>
              <Link href={lien(chemin, t)}>
                <i>
                  <Icon name={t.icone} />
                </i>
                <span>
                  <b>{t.nom}</b>
                  <small>{t.aide}</small>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    ))}
  </div>
);

/** Une phrase qui dit où en est l'événement, et une seule chose à faire ensuite. `agents` : combien peuvent scanner, si on le sait. */
export function Situation({ event: e, chemin, liste, quand, agents, now }: { event: ManagedEvent; chemin: string; liste: Rayon[]; quand: ReturnType<typeof moment>; agents?: number; now: number }) {
  if (e.status !== 'published' && e.status !== 'submitted') return null;
  const possible = (cle: string) => liste.flatMap((r) => r.taches).find((t) => t.cle === cle);
  const jours = Math.ceil((Date.parse(e.startsAt) - now) / JOUR);
  const [ton, titre, texte, cle, bouton]: [string, string, string, string?, string?] =
    e.status === 'submitted'
      ? ['attend', 'En attente de validation', '8Tickets vérifie l’événement avant de le mettre en ligne.']
      : quand === 'apres'
        ? ['', 'L’événement est terminé', `${plural(e.sold ?? 0, 'place vendue', 'places vendues')} en tout.`, 'ventes', 'Voir les ventes']
        : quand === 'jour' && agents === 0
          ? ['alerte', 'C’est maintenant, et aucun agent ne peut scanner', 'Ajoutez les personnes qui contrôlent les billets à l’entrée.', 'entree', 'Ajouter un agent']
          : quand === 'jour'
            ? ['ok', 'C’est le grand jour', 'Suivez les entrées pendant que vos agents scannent les billets.', 'direct', 'Suivre les entrées']
            : !e.salesOpen
              ? ['attend', 'La vente est fermée', e.salesOpenAt ? 'Elle s’ouvrira toute seule à la date prévue. L’événement se voit déjà sur le site.' : 'L’événement se voit sur le site, mais personne ne peut acheter.', 'vente', 'Ouvrir la vente']
              : agents === 0 && jours <= 14
                ? ['alerte', `Dans ${plural(jours, 'jour', 'jours')} : ajoutez vos agents`, 'Sans agent, personne ne pourra scanner les billets à l’entrée.', 'entree', 'Ajouter un agent']
                : ['ok', 'Tout va bien, la vente est ouverte', 'Les clients peuvent acheter leurs places. Partagez l’événement pour vendre plus.', 'partage', 'Partager l’événement'];
  const suite = cle ? possible(cle) : undefined;
  return (
    <section className={`situation ${ton}`} aria-label="Où en est l’événement">
      <div>
        <h2>{titre}</h2>
        <p>{suite || cle !== 'partage' ? texte : 'Les clients peuvent acheter leurs places.'}</p>
      </div>
      {suite && (
        <Link className="btn or" href={lien(chemin, suite)}>
          {bouton}
        </Link>
      )}
    </section>
  );
}

/** Deux chiffres seulement : les places, et l'argent. */
export const Resume = ({ event: e, total, francs, admin }: { event: ManagedEvent; total: number; francs: (n: number) => string; admin: boolean }) => (
  <div className={`resume ${e.revenueXof === undefined ? 'seul' : ''}`}>
    <div>
      <span>Places vendues</span>
      <b>{nombre(e.sold ?? 0)}</b>
      <small>sur {nombre(total)} places</small>
      <i className="jauge" style={{ '--p': `${total ? ((e.sold ?? 0) / total) * 100 : 0}%` } as React.CSSProperties} />
    </div>
    {e.revenueXof !== undefined && (
      <div>
        <span>{admin ? 'Argent pour l’organisateur' : 'Argent pour vous'}</span>
        <b>{francs(e.netXof ?? 0)}</b>
        <small>
          {e.commissionXof ? `${francs(e.revenueXof)} de ventes, moins ${francs(e.commissionXof)} pour 8Tickets` : 'Le prix de toutes les places vendues'}
        </small>
      </div>
    )}
  </div>
);
