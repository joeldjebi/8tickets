import type { PublicEvent } from '@/lib/api';
import { APP } from '@/textes/app';
import { TEXTES_VISIBLES } from '@/textes/societe';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Bouton d'un magasin : un lien si l'app y est, sinon une simple annonce. */
const magasin = (os: 'ios' | 'android', nom: string) =>
  APP[os]
    ? `<a class="btn ap-store" data-os="${os}" href="${esc(APP[os])}" target="_blank" rel="noopener"><small>Télécharger sur</small>${nom}</a>`
    : `<span class="btn ap-store bientot" data-os="${os}"><small>Bientôt sur</small>${nom}</span>`;
const PUBLIEE = !!(APP.ios || APP.android);

/** Entrée des organisateurs, dans le menu : leur espace s'ils sont connectés, sinon le panneau `#organiser`. */
const ICONE = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4.5h14v3.2a2.3 2.3 0 0 0 0 4.6v3.2H3v-3.2a2.3 2.3 0 0 0 0-4.6z"/><path d="M10 7.6v4.8M7.6 10h4.8"/></svg>';
const acces = (connecte: boolean) =>
  connecte
    ? `<a class="orga-m" href="/organisateur" aria-label="Mon espace">${ICONE}<span class="larg">Mon espace</span><span class="mob" aria-hidden="true">Espace</span></a>`
    : `<a class="orga-m" href="/connexion" data-orga aria-haspopup="dialog">${ICONE}<span class="larg">Organisateur</span><span class="mob">Organiser</span></a>`;
/** Les mots montent un par un, comme les titres de l'accueil. */
const monte = (lignes: string[]) => {
  let n = 0;
  return lignes.map((l) => `<span class="lg">${l.split(' ').map((m) => `<i style="--n:${(n += 2)}">${m}</i>`).join(' ')}</span>`).join(' ');
};
const PANNEAU = `<dialog id="organiser" aria-labelledby="og"><div class="og-h"><div class="og-s" aria-hidden="true">${Array.from({ length: 24 }, (_, i) => `<i style="--n:${(i * 7) % 24}"></i>`).join('')}</div><button class="og-x" data-ferme aria-label="Fermer"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15"/></svg></button>
 <h2 id="og">${monte(['Vous organisez', 'un événement ?'])}</h2><p>Mettez-le en ligne et vendez vos billets.</p><a class="btn or" href="/inscription" autofocus>Créer mon événement</a></div>
 <p class="og-b">Déjà un compte ? <a href="/connexion">Se connecter</a></p></dialog>`;

/**
 * HTML de la maquette C. Les liens et la fiche servent aux moteurs de recherche :
 * le moteur d'animation les remplace dès qu'il démarre.
 */
export function shell(page: string, tous: PublicEvent[], moyens: string[], current?: PublicEvent, connecte = false) {
  const events = tous.filter((e) => !e.cancelled);
  const suite = events
    .slice(0, 4)
    .map((e, i) => {
      const jour = new Date(e.startsAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
      return `<a href="/evenement/${esc(e.slug)}" data-ev="${i}"><b>${esc(e.title)}</b><span>${jour}, ${esc(e.commune)}</span></a>`;
    })
    .join('');
  const liens = events.map((e) => `<a class="vh" href="/evenement/${esc(e.slug)}">${esc(e.title)}</a>`).join('');
  const fiche = current ? `<div class="vh"><h1>${esc(current.title)}</h1><p>${esc(current.description)}</p></div>` : '';
  return `<header><button class="logo" data-home aria-label="8Tickets, accueil"><img class="larg" src="/logo.png" alt="" width="800" height="175"><img class="mob" src="/m.png" alt="" width="200" height="200"></button><nav class="track" aria-label="Étapes, de l’achat à l’entrée"></nav>${acces(connecte)}</header>
<main>
<section id="accueil"${page === 'accueil' ? '' : ' hidden'}><h1 class="vh">8Tickets, le maestro de la billetterie en Côte d’Ivoire</h1>
 <div id="recit"><div class="stage">
  <div class="fonds"></div><div class="lay l-nuit"></div><div class="lay l-jour"></div><div class="lay l-finale"></div>
  <div class="bil" style="visibility:hidden"></div><canvas id="pts" aria-hidden="true"></canvas>
  <div class="hero" style="visibility:hidden"><div class="bloc"><p class="quand"></p><div class="titre"></div><div class="agir"><button class="btn" id="voir">Prendre ma place</button><span>ou faites défiler</span></div></div><div class="tabs"><button id="pause"></button><div></div></div></div>
  <div class="say bas" style="visibility:hidden"><h2>Entrez dans la salle</h2><p>Tournez autour, approchez-vous, trouvez votre siège.</p></div>
  <div class="say bas" style="visibility:hidden"><h2>Asseyez-vous avant de payer</h2><p>Voici la scène vue du bloc H, rang 3.</p></div>
  <div class="say haut" style="visibility:hidden"><h2>Payez comme d’habitude</h2><ul class="ops"></ul></div>
  <div class="say fin" style="visibility:hidden"><h2>C’est votre place</h2><p>Votre billet arrive tout de suite. Montrez-le à l’entrée.</p><button class="btn" id="fin">Choisir mes places</button><button class="btn" id="versmur">Tous les événements</button></div>
 </div></div>
 <div class="ouvre" id="prog"><h2>À l’affiche</h2><div class="filtres" role="group" aria-label="Filtrer"></div></div><div class="mur">${liens}</div>
 <div id="entree"><div class="stage"><canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas><div class="bil" aria-hidden="true" style="visibility:hidden"></div>
  <div class="say bas" style="visibility:hidden"><h2>C’est le grand soir</h2><p>Suivez la foule jusqu’à l’entrée du stade.</p></div>
  <div class="say fin" style="visibility:hidden"><h2>Montrez votre billet</h2><p>Sur votre téléphone ou imprimé, il se scanne en un instant.</p></div>
  <div class="say haut" style="visibility:hidden"><h2>Billet validé, entrez !</h2></div>
  <div class="say bas" style="visibility:hidden"><h2>Vous y êtes</h2><p>Installez-vous, la soirée commence.</p><button class="btn" id="entrer">Prendre ma place</button></div>
 </div></div>
 <section id="app" aria-label="L’app 8Tickets"><div class="stage"><canvas aria-hidden="true"></canvas>
  <div class="ap-tel" aria-hidden="true">${'<i></i>'.repeat(7)}<div class="ap-face"><div class="ap-ecran"></div></div></div>
  <div class="ap-say"><h2>Et la prochaine ?</h2><p>Elle tient dans votre poche, avec l’app 8Tickets.</p></div>
  <div class="ap-say"><h2>Votre billet, même sans réseau</h2><p>Il reste sur votre téléphone, prêt pour l’entrée.</p></div>
  <div class="ap-say"><h2>Un QR code qui change</h2><p>Toutes les 15 secondes sur les billets renforcés. Une capture d’écran ne suffit plus pour entrer.</p></div>
  <div class="ap-say"><h2>La date change ? L’app vous prévient</h2><p>Une notification arrive sur votre téléphone. Vos billets restent valables.</p></div>
  <div class="ap-say ap-fin"><h2>${PUBLIEE ? 'Téléchargez l’app 8Tickets' : 'L’app 8Tickets arrive'}</h2><p>Vos sorties et vos billets, dans la poche.</p><div class="ap-b">${magasin('ios', 'l’App Store')}${magasin('android', 'Google Play')}</div><div class="ap-scan" hidden><span></span><p>Scannez avec votre téléphone pour ouvrir le bon magasin.</p></div></div>
 </div></section>
 <section class="orga" aria-labelledby="ot"><canvas role="img" aria-label="Une salle de spectacle avec une affiche sur l’écran de la scène"></canvas>
  <div class="orga-t"><h2 class="rv" id="ot">Votre affiche en vedette</h2><div class="rv"><p>Elle ouvre la page d’accueil, puis devient l’écran de la salle. Vous choisissez la salle, fixez vos prix et suivez vos ventes.</p>
   <div class="orga-b"><a class="btn" href="/inscription">Créer mon événement</a><label class="btn essayer"><span>Essayer mon affiche</span><span>Changer d’affiche</span><input type="file" accept="image/*"></label><button class="btn voir">La voir à l’accueil</button></div>
   <p class="etat" role="status"></p></div></div>
  <p class="lacher" aria-hidden="true">Lâchez votre affiche ici</p></section>
 <footer><div class="pied">
  <nav class="suite" aria-label="Prochains événements"><h2>Prochains événements</h2>${suite}</nav>
  <nav aria-label="Billets"><h2>Billets</h2><a href="/#prog" data-mur>Tous les événements</a><button data-step="3" id="mesbillets" hidden>Mes derniers billets</button><button data-retrouver>Retrouver mes billets</button>${moyens.length ? `<h3>Paiement</h3><p>${moyens.map(esc).join(', ')}</p>` : ''}</nav>
  <nav aria-label="Organisateurs"><h2>Organisateurs</h2><a href="/inscription">Créer un compte</a><a href="/connexion">Se connecter</a><a href="/organisateur">Mon espace</a></nav></div>
  <canvas aria-hidden="true"></canvas>
  <div class="bas"><span>© ${new Date().getUTCFullYear()} 8Tickets, le maestro de la billetterie en Côte d’Ivoire</span><a href="/confidentialite">Confidentialité</a>${TEXTES_VISIBLES ? '<a href="/conditions-de-vente">Conditions de vente</a><a href="/mentions-legales">Mentions légales</a>' : ''}<button data-home>Haut de page</button></div></footer>
</section>
<section id="evenement"${page === 'evenement' ? '' : ' hidden'}>${fiche}</section><section id="places" hidden></section><section id="paiement" hidden></section>
</main>
<dialog id="depot" aria-labelledby="dt"><h2 id="dt">Essayez votre affiche</h2><p>L’image reste dans votre navigateur, elle n’est envoyée nulle part.</p><label class="n" for="nom">Nom de l’événement<input id="nom" maxlength="48" placeholder="Festival des Lagunes"></label><label class="zone" for="fichier"><span>Choisissez une image ou glissez-la ici</span><input id="fichier" type="file" accept="image/*"></label><p id="depmsg" role="alert"></p><button id="ferme">Fermer</button></dialog>
<dialog id="retrouve" aria-labelledby="rt"><form novalidate></form></dialog>
${connecte ? '' : PANNEAU}`;
}
