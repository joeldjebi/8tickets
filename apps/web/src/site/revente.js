// Billets remis en vente par un spectateur qui ne peut plus venir. 8Tickets les confirme avant.
import { send } from '@/gestion/client';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const MONTRES = 3;

/** Le détail du prix : la revente coûte plus cher que le guichet, cela se dit avant de choisir. */
export const detailRevente = (r, F) =>
  r.feeXof ? `Billet ${F(r.priceXof)} + frais de revente ${F(r.feeXof)}` : 'Au prix de départ';

/**
 * Remplit la zone, et la vide quand plus rien n'est en revente.
 * `gardee` : la commande de revente déjà ouverte par cet acheteur. `prendre(id)` réserve la place.
 */
export async function reventes(zone, slug, { F, gardee, prendre, suite }) {
  if (!zone) return;
  const liste = await send(`/events/${slug}/resales`, 'GET').catch(() => []);
  if (!zone.isConnected) return;
  const cle = JSON.stringify([liste, gardee?.token]);
  if (zone.dataset.cle === cle) return; // rien de neuf : on ne bouge pas sous le doigt
  zone.dataset.cle = cle;
  if (!liste.length && !gardee) return zone.replaceChildren();
  const tout = 'tout' in zone.dataset,
    n = liste.length;
  zone.innerHTML = `<section class="reventes"><h3>${n ? `${n} billet${n > 1 ? 's' : ''} en revente` : 'Billet en revente'}</h3><p>Rendu${n > 1 ? 's' : ''} par ${n > 1 ? 'des spectateurs qui ne peuvent' : 'un spectateur qui ne peut'} plus venir. Un nouveau billet est créé pour vous.</p><ul>${
    gardee
      ? `<li class="gardee"><span><b>${esc(gardee.seats[0].category)}</b>Cette place est gardée pour vous</span><strong>${F(gardee.totalXof)}</strong><button type="button" data-suite>Continuer</button></li>`
      : ''
  }${liste
    .map(
      (r, i) =>
        `<li${i >= MONTRES && !tout ? ' hidden' : ''}><span><b>${esc(r.category)}</b>${esc(/libre/i.test(r.place) ? 'Placement libre' : r.place)}${r.entrance ? `, ${esc(r.entrance)}` : ''}<small>${detailRevente(r, F)}</small></span><strong>${F(r.totalXof)}</strong><button type="button" data-prendre="${r.id}" aria-label="Prendre cette place, ${esc(r.category)}, ${esc(r.place)}, ${F(r.totalXof)}">Prendre cette place</button></li>`,
    )
    .join('')}</ul>${n > MONTRES && !tout ? `<button type="button" class="lien" data-tout>Voir les ${n} billets</button>` : ''}<p role="alert"></p></section>`;
  zone.onclick = async (x) => {
    const b = x.target.closest('button');
    if (!b) return;
    if ('suite' in b.dataset) return suite();
    if ('tout' in b.dataset) {
      zone.dataset.tout = '';
      zone.querySelectorAll('li[hidden]').forEach((l) => (l.hidden = false));
      return b.remove();
    }
    const boutons = zone.querySelectorAll('button');
    boutons.forEach((k) => (k.disabled = true));
    try {
      await prendre(b.dataset.prendre);
    } catch (err) {
      delete zone.dataset.cle;
      await reventes(zone, slug, { F, gardee, prendre, suite });
      const note = zone.querySelector('[role=alert]');
      if (note) note.textContent = err.message;
      else zone.innerHTML = `<section class="reventes"><p role="alert">${esc(err.message)}</p></section>`;
    }
    boutons.forEach((k) => (k.disabled = false));
  };
}

/** En haut de « Votre billet est prêt », pour celui qui a revendu. */
export const vendus = (o, F) => {
  const l = o.seats.filter((s) => s.resale?.state === 'sold');
  if (!l.length) return null;
  const somme = l.reduce((n, s) => n + s.resale.backXof, 0);
  return {
    tous: l.length === o.seats.length,
    texte: l.every((s) => s.resale.refundedAt)
      ? `Nous vous avons remboursé ${F(somme)}.`
      : `Nous vous remboursons ${F(somme)}. Vous n’avez rien à faire : un e-mail vous préviendra quand l’argent est parti.`,
    titre: l.length > 1 ? `${l.length} billets revendus` : 'Billet revendu',
  };
};
