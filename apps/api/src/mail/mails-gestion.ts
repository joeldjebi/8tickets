import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Mailable } from '@nestjs/mail';
import type { Access } from '../db/schema.js';
import { codeBlock, esc, page, red } from './mails.js';

const francs = (n: number) =>
  `${n.toLocaleString('fr-FR').replace(/\s/g, '\u00a0')}\u00a0F`;
const small = 'margin-bottom:0;color:#6F5358;font-size:14px';
const button = (url: string, text: string) =>
  `<p style="margin:28px 0 20px"><a href="${esc(url)}" style="${red}">${text}</a></p>`;

/** Code pour choisir un nouveau mot de passe. */
@Injectable()
export class ResetMail implements Mailable<{
  name: string;
  code: string;
  minutes: number;
}> {
  render(d: { name: string; code: string; minutes: number }) {
    return {
      subject: `${d.code} : votre code pour changer de mot de passe`,
      html: page(`<p style="margin-top:0">Bonjour ${esc(d.name)},</p>
<p>Voici le code pour choisir un nouveau mot de passe :</p>
${codeBlock(d.code, d.minutes)} Ne le donnez à personne : l’équipe 8Tickets ne vous le demandera jamais.</p>
<p style="${small}">Vous n’avez rien demandé ? Ignorez cet e-mail, votre mot de passe ne change pas.</p>`),
    };
  }
}

/** Prévient après chaque changement : si ce n'était pas la bonne personne, elle le sait. */
@Injectable()
export class PasswordChangedMail implements Mailable<{ name: string }> {
  constructor(private readonly config: ConfigService) {}
  render(d: { name: string }) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: 'Votre mot de passe 8Tickets a changé',
      html: page(`<p style="margin-top:0">Bonjour ${esc(d.name)},</p>
<p>Votre mot de passe vient d’être changé. Les autres appareils connectés à votre compte ont été déconnectés.</p>
<p style="${small}">Ce n’était pas vous ? Choisissez tout de suite un nouveau mot de passe avec <a href="${esc(`${site}/mot-de-passe`)}" style="color:#B3112B">« Mot de passe oublié »</a>.</p>`),
    };
  }
}

export const ACCESS: Record<Access, { name: string; can: string }> = {
  owner: {
    name: 'Responsable',
    can: 'Vous pourrez tout gérer, y compris l’argent et l’équipe.',
  },
  assistant: {
    name: 'Assistant',
    can: 'Vous pourrez préparer et suivre les événements. Les montants restent cachés.',
  },
  accountant: {
    name: 'Comptable',
    can: 'Vous pourrez voir les ventes, les reversements et les fichiers.',
  },
};

@Injectable()
export class InvitationMail implements Mailable<{
  from: string;
  team: string;
  /** Équipe d'une compagnie d'assurance : les rôles n'y ouvrent pas les mêmes choses. */
  insurer?: boolean;
  access: Access;
  token: string;
  days: number;
}> {
  constructor(private readonly config: ConfigService) {}
  render(d: {
    from: string;
    team: string;
    insurer?: boolean;
    access: Access;
    token: string;
    days: number;
  }) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: `${d.from} vous invite dans l’équipe ${d.team}`,
      html: page(`<p style="margin-top:0">Bonjour,</p>
<p><b>${esc(d.from)}</b> vous invite dans l’équipe <b>${esc(d.team)}</b>.</p>
<p style="background:#FCE8EB;border-radius:12px;padding:16px 18px">Votre rôle : <b>${ACCESS[d.access].name}</b><br>${d.insurer && d.access === 'assistant' ? 'Vous pourrez répondre aux demandes des clients.' : ACCESS[d.access].can}</p>
<p>Touchez le bouton pour choisir votre mot de passe.</p>
${button(`${site}/invitation/${d.token}`, 'Choisir mon mot de passe')}
<p style="${small}">Ce lien est personnel et valable ${d.days} jours. Vous ne connaissez pas cette personne ? Ignorez cet e-mail.</p>`),
    };
  }
}

/** Lien vers la clé d'un partenaire de scan. La clé elle-même n'est jamais écrite dans l'e-mail. */
@Injectable()
export class PartnerMail implements Mailable<{
  name: string;
  contact: string;
  token: string;
  hours: number;
}> {
  constructor(private readonly config: ConfigService) {}
  render(d: { name: string; contact: string; token: string; hours: number }) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: 'Votre accès pour scanner les billets 8Tickets',
      html: page(`<p style="margin-top:0">Bonjour ${esc(d.contact)},</p>
<p><b>${esc(d.name)}</b> peut maintenant scanner les billets 8Tickets avec sa propre application.</p>
<p>Votre clé d’accès vous attend sur cette page :</p>
${button(`${site}/cle-partenaire/${d.token}`, 'Voir ma clé')}
<p>Ce lien est valable <b>${d.hours} heures</b>. Gardez la clé dans un endroit sûr : elle remplace un mot de passe.</p>
<p>Votre développeur trouvera tout ici : <a href="${esc(`${site}/partenaires`)}">documentation et codes de test</a>.</p>
<p style="${small}">Ne transférez pas cet e-mail. Vous n’attendiez pas cet accès ? Prévenez 8Tickets.</p>`),
    };
  }
}

@Injectable()
export class PayoutMail implements Mailable<{
  name: string;
  amountXof: number;
  event: string;
  method: string;
  reference: string | null;
}> {
  constructor(private readonly config: ConfigService) {}
  render(d: {
    name: string;
    amountXof: number;
    event: string;
    method: string;
    reference: string | null;
  }) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: `Reversement de ${francs(d.amountXof)} pour ${d.event}`,
      html: page(`<p style="margin-top:0">Bonjour ${esc(d.name)},</p>
<p>Un reversement vient d’être enregistré pour <b>${esc(d.event)}</b>.</p>
<p style="background:#FCE8EB;border-radius:12px;padding:16px 18px">Montant : <b>${francs(d.amountXof)}</b><br>Moyen : <b>${esc(d.method)}</b>${d.reference ? `<br>Référence : <b>${esc(d.reference)}</b>` : ''}</p>
${button(`${site}/organisateur/reversements`, 'Voir le reçu')}
<p style="${small}">Vous n’avez rien reçu ? Prévenez 8Tickets.</p>`),
    };
  }
}

export interface Cancelled {
  title: string;
  date: string;
  reason: string;
  token: string;
  /** Somme rendue à l'acheteur ; 0 si rien n'a été payé, `null` pour un billet reçu d'un ami. */
  refundXof: number | null;
}
/** L'événement n'aura pas lieu. */
@Injectable()
export class CancelledMail implements Mailable<Cancelled> {
  constructor(private readonly config: ConfigService) {}
  render(d: Cancelled) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: `Annulé : ${d.title}`,
      html: page(`<p style="margin-top:0"><b>${esc(d.title)}</b>, prévu ${esc(d.date)}, est annulé. Vos billets ne permettent plus d’entrer.</p>
<p style="background:#FCE8EB;border-radius:12px;padding:16px 18px">${esc(d.reason)}</p>
${
  d.refundXof === null
    ? '<p>Ce billet vous avait été envoyé : c’est la personne qui l’a acheté qui sera remboursée.</p>'
    : d.refundXof
      ? `<p>Nous vous remboursons <b>${francs(d.refundXof)}</b>, frais compris. Vous n’avez rien à faire.</p>
${button(`${site}/commande/${d.token}`, 'Suivre mon remboursement')}`
      : '<p>Vous n’aviez rien payé : il n’y a rien à rembourser.</p>'
}
<p style="${small}">8Tickets ne vous demandera jamais un code ou un mot de passe pour vous rembourser.</p>`),
    };
  }
}

/** Au super admin : un client veut revendre son billet, il attend une réponse. */
@Injectable()
export class ResaleAskMail implements Mailable<{
  event: string;
  place: string;
  priceXof: number;
  totalXof: number;
}> {
  constructor(private readonly config: ConfigService) {}
  render(d: {
    event: string;
    place: string;
    priceXof: number;
    totalXof: number;
  }) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: `Revente à confirmer : ${d.event}`,
      html: page(`<p style="margin-top:0">Un client veut revendre son billet pour <b>${esc(d.event)}</b>.</p>
<p style="background:#FCE8EB;border-radius:12px;padding:16px 18px">Place : <b>${esc(d.place)}</b><br>Prix payé : <b>${francs(d.priceXof)}</b><br>Prix de revente : <b>${francs(d.totalXof)}</b></p>
<p>Il ne sera en vente qu’après votre accord.</p>
${button(`${site}/admin/reventes`, 'Répondre')}`),
    };
  }
}

/** Suivi d'un paiement en plusieurs fois, ou d'une revente : versement reçu, billets qui partent, rappel, remboursement. */
@Injectable()
export class PlanMail implements Mailable<{
  title: string;
  lines: string[];
  button: string;
  token: string;
}> {
  constructor(private readonly config: ConfigService) {}
  render(d: { title: string; lines: string[]; button: string; token: string }) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: d.title,
      html: page(`<p style="margin-top:0;font-size:20px;font-weight:bold">${esc(d.title)}</p>
${d.lines.map((l) => `<p>${esc(l)}</p>`).join('\n')}
${button(`${site}/commande/${d.token}`, d.button)}
<p style="${small}">Ce lien est personnel : ne transférez pas cet e-mail.</p>`),
    };
  }
}
