// Paiement en plusieurs fois : le choix avant de payer, puis le suivi des versements.
import { send } from '@/gestion/client';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const s = (n) => (n > 1 ? 's' : '');
const pc = (n) => `${String(n).replace('.', ',')} %`;
const nombre = (t) => Number(String(t).replace(/\D/g, '')) || 0;
export const jour = (iso) =>
  `${new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Africa/Abidjan', weekday: 'long', day: 'numeric', month: 'long' })} à ${iso.slice(11, 16).replace(':', ' h ')}`;

/** « Tout est rendu », « 98 % », « rien » : une règle de remboursement en clair. */
const rendu = ({ percent, minusFees }, feePercent) =>
  !percent
    ? 'rien n’est rendu'
    : `${percent === 100 ? 'tout est rendu' : `${pc(percent)} rendus`}${minusFees ? `, moins ${pc(feePercent)} de frais de paiement` : ''}`;

/** Les conditions, avant de payer comme pendant le suivi. */
const regles = (c) => `<dl class="regles">
  <div><dt>Date limite</dt><dd>Payez tout avant le <b>${jour(c.deadline)}</b>.</dd></div>
  <div><dt>Versements</dt><dd>${c.maxPayments} au plus, quand vous voulez, au moins ${c.minPaymentXof.toLocaleString('fr-FR')} F chacun.</dd></div>
  <div><dt>Votre place</dt><dd>${c.mode === 'reserved' ? 'Elle est <b>gardée pour vous</b> jusqu’à la date limite.' : 'Elle <b>n’est pas réservée</b>. Les autres peuvent acheter pendant que vous payez. Nous vous prévenons quand les billets s’épuisent.'}</dd></div>
  <div><dt>Si vous arrêtez</dt><dd>${cap(rendu(c.refunds.quit, c.feePercent))}.</dd></div>
  <div><dt>Date dépassée</dt><dd>${cap(rendu(c.refunds.late, c.feePercent))}.</dd></div>
  ${c.mode === 'reserved' ? '' : `<div><dt>Plus de billets</dt><dd>${cap(rendu(c.refunds.soldout, c.feePercent))}.</dd></div>`}
  <div><dt>Événement annulé</dt><dd>${cap(rendu(c.refunds.cancelled, c.feePercent))}.</dd></div>
  <div><dt>Événement reporté</dt><dd>Vous gardez vos versements, ou ${rendu(c.refunds.postponed, c.feePercent)}.</dd></div>
</dl>`;
const cap = (t) => t[0].toUpperCase() + t.slice(1);

/** Montant d'un versement, avec des raccourcis. */
const montant = (least, left, valeur, F) => `<label class="tel verse" for="verse"><span>Combien versez-vous maintenant ?</span><input id="verse" inputmode="numeric" autocomplete="off" value="${valeur}" ${least >= left ? 'readonly' : ''}><small>${least >= left ? 'C’est votre dernier versement : il solde tout.' : `De ${F(least)} à ${F(left)}.`}</small></label>`;

/** Deux façons de payer. `en` : la deuxième est choisie. */
export const choix = (o, en, valeur, F) =>
  !o.offer
    ? ''
    : `<div class="facons" role="radiogroup" aria-label="Façon de payer"><label><input type="radio" name="facon" value="une" ${en ? '' : 'checked'}><span><b>En une fois</b>${F(o.totalXof)}</span></label><label><input type="radio" name="facon" value="plusieurs" ${en ? 'checked' : ''}><span><b>En plusieurs fois</b>${F(o.offer.firstXof)} maintenant</span></label></div>${
        en
          ? `<div class="conditions">${montant(o.offer.firstXof, o.totalXof, valeur || o.offer.firstXof, F)}${regles(o.offer)}<label class="accord"><input type="checkbox" required><span>J’ai lu ces conditions et je les accepte.</span></label></div>`
          : ''
      }`;

/** Suivi : ce qui est payé, ce qui reste, et ce qu'il risque. */
export function suivi(o, places, F) {
  const p = o.plan,
    fait = Math.round((100 * p.paidXof) / (p.paidXof + p.leftXof));
  return `<h1 class="somme" aria-label="Il reste ${F(p.leftXof)} à payer">${[...F(p.leftXof)].map((c, i) => `<i style="--n:${i}">${c}</i>`).join('')}</h1>
  <p class="reste">reste à payer avant le <b>${jour(p.deadline)}</b></p>
  <div class="avance" role="img" aria-label="${fait} % payés"><i style="--p:${fait}%"></i></div>
  <p class="paye"><span>Payé <b>${F(p.paidXof)}</b> sur ${F(o.totalXof)}</span><span>${p.paymentsLeft} versement${s(p.paymentsLeft)} possible${s(p.paymentsLeft)}</span></p>
  ${
    p.holdUntil
      ? `<p class="etat-place gardee">Vos places sont gardées pendant <b id="garde"></b> : ${places}. Payez le reste maintenant.</p>`
      : p.mode === 'reserved'
        ? '<p class="etat-place gardee">Votre place est gardée jusqu’à la date limite.</p>'
        : `<p class="etat-place"><b>Votre place n’est pas réservée.</b> ${p.stock.map((x) => `Il reste ${x.left.toLocaleString('fr-FR')} billet${s(x.left)} « ${esc(x.category)} »`).join('. ')}.</p>`
  }
  ${p.postponed ? `<div class="report"><b>L’événement est reporté.</b><p>Gardez vos versements pour la nouvelle date, ou soyez remboursé de ${F(p.quitXof)}.</p><div><button type="button" class="btn" data-garder>Je garde</button><button type="button" class="btn ligne2" data-arreter>Me rembourser</button></div></div>` : ''}`;
}
export const verser = (o, valeur, F) => montant(o.plan.leastXof, o.plan.leftXof, valeur || (o.plan.holdUntil ? o.plan.leftXof : o.plan.leastXof), F);

export const MOYENS = { orange: 'Orange Money', mtn: 'MTN MoMo', moov: 'Moov Money', wave: 'Wave', card: 'Carte bancaire' };
/** Sous le formulaire : l'historique, les conditions, et arrêter. */
export const details = (o, F) => `<div class="versements"><details open><summary>Mes versements</summary><ul>${o.plan.payments.map((v) => `<li><span>${new Date(v.at).toLocaleDateString('fr-FR', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'long' })}, ${esc(MOYENS[v.method] ?? v.method)}</span><b>${F(v.amountXof)}</b></li>`).join('')}</ul></details>
  <details><summary>Les conditions</summary>${regles({ ...o.plan })}</details>
  ${o.plan.postponed ? '' : `<details><summary>Arrêter et être remboursé</summary><p>Vous récupérez <b>${F(o.plan.quitXof)}</b> sur les ${F(o.plan.paidXof)} versés, et votre commande est annulée. On ne peut pas revenir en arrière.</p><button type="button" class="btn ligne2" data-arreter>Arrêter mon paiement</button></details>`}</div>`;

const POURQUOI = {
  soldout: ['Il n’y a plus assez de billets', 'Les derniers sont partis avant la fin de vos versements.'],
  late: ['La date limite est passée', 'Le reste n’a pas été payé à temps.'],
  quit: ['Votre paiement est arrêté', 'Votre commande est annulée, comme demandé.'],
  postponed: ['Votre paiement est arrêté', 'L’événement a été reporté.'],
};
/** Paiement arrêté avant la fin : [titre, texte], ou rien. */
export const fini = (o, F) => {
  const p = POURQUOI[o.plan?.closedAs];
  if (!p) return null;
  const { refund: r } = o;
  return [
    p[0],
    `${p[1]} ${!r ? 'Selon les conditions acceptées, il n’y a rien à vous rendre.' : r.done ? `Nous vous avons remboursé ${F(r.amountXof)}.` : `Nous vous remboursons ${F(r.amountXof)}. Vous n’avez rien à faire : cette page vous dira quand c’est fait.`}`,
  ];
};

/** Boutons du suivi. `fait(commande)` : la commande après le geste. */
export function brancherSuivi(zone, o, fait) {
  let rebours = 0;
  const garde = zone.querySelector('#garde');
  if (garde) {
    const fin = Date.parse(o.plan.holdUntil),
      dire = () => {
        if (!garde.isConnected) return clearInterval(rebours);
        const t = Math.max(0, Math.round((fin - Date.now()) / 1000));
        garde.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
        if (!t) {
          clearInterval(rebours);
          send(`/orders/${o.token}`, 'GET').then(fait, () => {});
        }
      };
    dire();
    rebours = setInterval(dire, 1000);
  }
  const geste = (b, quoi) =>
    (b.onclick = async () => {
      // Un arrêt ne se défait pas : un deuxième appui le confirme.
      if (quoi === 'quit' && b.dataset.sur === undefined) {
        b.dataset.sur = '';
        b.textContent = 'Appuyez encore pour confirmer';
        return;
      }
      b.disabled = true;
      try {
        fait(await send(`/orders/${o.token}/instalments/${quoi}`, 'POST'));
      } catch (err) {
        b.disabled = false;
        fait(null, err.message);
      }
    });
  zone.querySelectorAll('[data-garder]').forEach((b) => geste(b, 'keep'));
  zone.querySelectorAll('[data-arreter]').forEach((b) => geste(b, 'quit'));
}
/** Le montant écrit, en francs. */
export const verse = (zone) => nombre(zone.querySelector('#verse')?.value);
