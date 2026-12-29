// Partage, itinéraire, agenda, liste d'attente et lien de suivi : ce qui entoure l'achat.
import { send } from '@/gestion/client';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const adresse = (e) => `${location.origin}/evenement/${e.slug}`;
const itineraire = (e) =>
  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${e.l}, Côte d’Ivoire`)}`;

export const lienCarte = (e) =>
  `<a href="${itineraire(e)}" target="_blank" rel="noreferrer">Itinéraire</a>`;
export const lienAgenda = (e) => `<a href="/api/events/${e.slug}/calendar.ics">Ajouter à mon agenda</a>`;
/** WhatsApp d'abord, puis le partage du téléphone ou la copie du lien. */
export const partage = (e, quand) =>
  `<a href="https://wa.me/?text=${encodeURIComponent(`${e.n}, ${quand} à ${e.h}, ${e.l}. ${adresse(e)}`)}" target="_blank" rel="noreferrer">Partager sur WhatsApp</a><button type="button" data-lien="${esc(e.slug)}" data-titre="${esc(e.n)}">Envoyer le lien</button>`;

/** Bouton « Envoyer le lien », où qu'il soit sur la page. */
export function brancherPartage(root, on) {
  root.addEventListener(
    'click',
    async (x) => {
      const b = x.target.closest('[data-lien]');
      if (!b) return;
      const url = adresse({ slug: b.dataset.lien });
      if (navigator.share) return navigator.share({ title: b.dataset.titre, url }).catch(() => {});
      const avant = b.textContent;
      try {
        await navigator.clipboard.writeText(url);
        b.textContent = 'Lien copié';
      } catch {
        b.textContent = url;
        return;
      }
      setTimeout(() => (b.textContent = avant), 2500);
    },
    on,
  );
}

/** « Prévenez-moi » : complet, ou vente fermée. Un seul e-mail partira. */
export function prevenir(zone, e, mail) {
  if (!zone || zone.firstChild) return;
  zone.innerHTML = `<form class="prevenir"><label for="attente">${e.ferme ? 'Être prévenu quand la vente ouvre' : 'Être prévenu si des places se libèrent'}</label><div><input id="attente" type="email" autocomplete="email" maxlength="200" placeholder="nom@exemple.com" value="${esc(mail)}" required><button class="btn">Prévenez-moi</button></div><p role="status"></p></form>`;
  const f = zone.firstChild,
    note = f.querySelector('p'),
    b = f.querySelector('button');
  f.onsubmit = async (x) => {
    x.preventDefault();
    b.disabled = true;
    note.textContent = '';
    try {
      await send(`/events/${e.slug}/waitlist`, 'POST', { email: f.querySelector('input').value });
      f.querySelector('div').hidden = true;
      note.textContent = 'C’est noté. Vous recevrez un seul e-mail, dès qu’on peut acheter. Rien n’est réservé : les premiers arrivés sont les premiers servis.';
    } catch (err) {
      note.textContent = err.message;
      b.disabled = false;
    }
  };
}

// ---------- Lien de suivi ----------
const SEPT_JOURS = 7 * 24 * 3600_000;
const lus = () => {
  try {
    return JSON.parse(localStorage.getItem('8t-de')) || {};
  } catch {
    return {};
  }
};
/** Retient le lien qui a amené l'acheteur, puis nettoie l'adresse. */
export function arrivee() {
  const de = new URLSearchParams(location.search).get('de'),
    [, a, slug] = location.pathname.split('/');
  if (!de || a !== 'evenement' || !/^[a-z0-9]{4,20}$/.test(de)) return;
  try {
    const frais = Object.entries(lus()).filter(([, v]) => v?.t > Date.now() - SEPT_JOURS);
    localStorage.setItem('8t-de', JSON.stringify({ ...Object.fromEntries(frais), [slug]: { c: de, t: Date.now() } }));
    // Une visite par onglet, même si la page est rechargée.
    if (sessionStorage.getItem('8t-de') !== de) {
      sessionStorage.setItem('8t-de', de);
      send(`/links/${de}`, 'POST').catch(() => {});
    }
  } catch {}
  history.replaceState(null, '', location.pathname);
}
export const venuDe = (slug) => {
  const v = lus()[slug];
  return v?.t > Date.now() - SEPT_JOURS ? v.c : undefined;
};

// ---------- Code promo ----------
/** Sous le récapitulatif : écrire un code, ou voir celui qui est appliqué. */
export const codePromo = (o, F) =>
  o.promo
    ? `<form id="promo"><p><span>Code <b>${esc(o.promo)}</b></span><span>−${F(o.discountXof)}</span></p><button class="lien" value="">Retirer le code</button><small role="alert"></small></form>`
    : o.promos
      ? `<form id="promo"><label for="code">Code promo</label><div><input id="code" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" required><button class="btn">Appliquer</button></div><small role="alert"></small></form>`
      : '';
/** `fait(commande)` : la commande avec son nouveau prix. */
export function brancherPromo(f, token, fait) {
  if (!f) return;
  f.onsubmit = async (x) => {
    x.preventDefault();
    const b = f.querySelector('button'),
      note = f.querySelector('small');
    b.disabled = true;
    note.textContent = '';
    try {
      fait(await send(`/orders/${token}/promo`, 'POST', { code: f.querySelector('input')?.value ?? '' }));
    } catch (err) {
      note.textContent = err.message;
      b.disabled = false;
    }
  };
}
