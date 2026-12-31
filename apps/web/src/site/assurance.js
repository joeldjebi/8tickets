// Assurance d'un billet : la proposition avant de payer, puis le résultat d'une demande.
import { send } from '@/gestion/client';
import { jour } from './tranches.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const bas = (t) => t[0].toLowerCase() + t.slice(1);

/** La carte, au-dessus des moyens de paiement. Jamais cochée d'avance. */
export const carteAssurance = (o, F) => {
  const a = o.insurance;
  if (!a) return '';
  const s = a.seats > 1;
  return `<section class="assurer${a.on ? ' oui' : ''}" id="assurer"><label><b>Assurer ${s ? `mes ${a.seats} billets` : 'mon billet'}</b><input type="checkbox" role="switch" name="assurance" ${a.on ? 'checked' : ''}></label><p>Un empêchement ? Vous récupérez <strong>100 % du prix ${s ? 'des billets' : 'du billet'}</strong>, soit ${F(a.coverXof)}.</p><p>${esc(a.cases.map((c, i) => (i ? bas(c.label) : c.label)).join(', '))}, avec un justificatif. Proposé par ${esc(a.insurer)}.</p><details><summary>Voir ce qui est couvert</summary><dl>${a.cases.map((c) => `<div><dt>${esc(c.label)}</dt><dd>${esc(c.proof)}</dd></div>`).join('')}</dl><ul><li>Demandez avant le ${jour(a.lastAt)}.</li><li>Les ${F(a.premiumXof)} d’assurance ne sont pas rendus.</li><li>Si vous envoyez ou revendez un billet, il n’est plus assuré.</li><li>Événement annulé : vous êtes remboursé même sans assurance.</li></ul></details><span class="prix">+ ${F(a.premiumXof)}</span><small role="alert"></small></section>`;
};
/** `fait(commande)` : la commande avec son nouveau prix. */
export function brancherAssurance(zone, token, fait) {
  const c = zone?.querySelector('[name=assurance]');
  if (!c) return;
  c.onchange = async (x) => {
    // Le formulaire autour écoute aussi ses champs.
    x.stopPropagation();
    c.disabled = true;
    try {
      fait(await send(`/orders/${token}/insurance`, 'POST', { on: c.checked }));
    } catch (err) {
      c.checked = !c.checked;
      c.disabled = false;
      zone.querySelector('[role=alert]').textContent = err.message;
    }
  };
}

/** Sur la page de la commande : les billets que l'assurance rembourse. */
export const rembourses = (o, F) => {
  const l = o.seats.filter((s) => s.insurance?.state === 'accepted');
  if (!l.length) return null;
  const somme = l.reduce((n, s) => n + s.insurance.amountXof, 0);
  return {
    nombre: l.length,
    titre: 'Demande acceptée',
    texte: l.every((s) => s.insurance.refundedAt)
      ? `Nous vous avons remboursé ${F(somme)} sur le numéro qui a payé.`
      : `Vous récupérez ${F(somme)} sur le numéro qui a payé. Un e-mail vous préviendra quand l’argent est parti.`,
  };
};
