import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Mailable } from '@nestjs/mail';

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
/** Même habillage pour tous : bandeau rouge, texte sur blanc, sans image à charger. */
export const page = (body: string) => `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#F6F1F2;font-family:Helvetica,Arial,sans-serif;color:#24060B">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border-radius:16px;overflow:hidden">
<tr><td style="background:#E31837;color:#FFFFFF;padding:20px 28px;font-size:22px;font-weight:bold">8Tickets</td></tr>
<tr><td style="padding:28px;font-size:16px;line-height:1.5">${body}</td></tr>
</table></td></tr></table></body></html>`;

@Injectable()
export class CodeMail implements Mailable<{
  name: string;
  code: string;
  minutes: number;
}> {
  render({
    name,
    code,
    minutes,
  }: {
    name: string;
    code: string;
    minutes: number;
  }) {
    return {
      subject: `${code} est votre code 8Tickets`,
      html: page(`<p style="margin-top:0">Bonjour ${esc(name)},</p>
<p>Voici le code pour créer votre espace organisateur :</p>
<p style="font-size:36px;font-weight:bold;letter-spacing:8px;color:#E31837;margin:24px 0">${code}</p>
<p>Il est valable ${minutes} minutes. Ne le donnez à personne : l’équipe 8Tickets ne vous le demandera jamais.</p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Vous n’avez rien demandé ? Ignorez cet e-mail, aucun compte ne sera créé.</p>`),
    };
  }
}

@Injectable()
export class WelcomeMail implements Mailable<{
  name: string;
  organization: string;
  email: string;
}> {
  constructor(private readonly config: ConfigService) {}

  render({
    name,
    organization,
    email,
  }: {
    name: string;
    organization: string;
    email: string;
  }) {
    const url = `${this.config.getOrThrow<string>('WEB_ORIGIN')}/organisateur`;
    return {
      subject: 'Votre compte organisateur 8Tickets est confirmé',
      html: page(`<p style="margin-top:0">Bienvenue ${esc(name)},</p>
<p>Votre compte organisateur est confirmé.</p>
<p style="background:#FCE8EB;border-radius:12px;padding:16px 18px">Structure : <b>${esc(organization)}</b><br>Adresse de connexion : <b>${esc(email)}</b></p>
<p>Pour vendre vos premiers billets :</p>
<ol style="padding-left:20px"><li>Créez votre événement : affiche, date et salle.</li><li>Choisissez vos catégories de places et vos prix.</li><li>Envoyez-le. Notre équipe le vérifie, puis il est mis en vente.</li></ol>
<p style="margin:28px 0 8px"><a href="${esc(url)}" style="background:#E31837;color:#FFFFFF;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:12px;display:inline-block">Ouvrir mon espace</a></p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Cet e-mail est envoyé automatiquement, les réponses ne sont pas lues.</p>`),
    };
  }
}

export interface MailedOrder {
  token: string;
  title: string;
  /** « samedi 27 février, 19 h 30 » */
  date: string;
  place: string;
  /** Billets renforcés : quand le QR code apparaît. */
  reveal: string | null;
  /** Invitation gratuite, offerte par l'organisateur. */
  gift?: boolean;
  seats: { label: string; category: string; entrance?: string | null }[];
}
export const red =
  'background:#E31837;color:#FFFFFF;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:12px;display:inline-block';
const SECURED =
  'Un billet renforcé ne s’affiche que sur un seul téléphone, et son QR code change sans arrêt : une capture ou une photo ne permet pas d’entrer. Pour donner un billet, utilisez « Envoyer à un ami ».';
const KEEP =
  'Ne transférez pas cet e-mail : qui a ce lien a vos billets, et un billet n’ouvre l’entrée qu’une fois.';
/** Une commande et son bouton. */
const ticketCard = (o: MailedOrder, site: string) => {
  const several = o.seats.length > 1;
  return `<div style="background:#FCE8EB;border-radius:12px;padding:18px;margin:18px 0">
<p style="margin:0;font-size:20px;font-weight:bold">${esc(o.title)}</p>
<p style="margin:4px 0 12px">${esc(o.date)}<br>${esc(o.place)}</p>
<p style="margin:0 0 16px">${o.seats.map((s) => `<b>${esc(s.label)}</b>, ${esc(s.category)}${s.entrance ? `<br>${esc(s.entrance)}` : ''}`).join('<br>')}</p>
<a href="${esc(`${site}/${o.reveal ? 'billet' : 'commande'}/${o.token}`)}" style="${red}">${o.reveal ? 'Ouvrir' : 'Voir'} ${several ? 'mes billets' : 'mon billet'}</a>
${o.reveal ? `<p style="margin:14px 0 0;font-size:14px">Le QR code apparaîtra le ${esc(o.reveal)}.</p>` : ''}
<p style="margin:14px 0 0;font-size:14px"><a href="${esc(`${site}/api/orders/${o.token}/tickets/pdf`)}" style="color:#B3112B">Télécharger ${o.reveal ? 'le reçu' : 'en PDF'}</a></p></div>`;
};

/** Envoyé dès que la commande est payée. */
@Injectable()
export class TicketsMail implements Mailable<MailedOrder> {
  constructor(private readonly config: ConfigService) {}

  render(order: MailedOrder) {
    const several = order.seats.length > 1;
    return {
      subject: order.gift
        ? `Votre invitation pour ${order.title}`
        : `${several ? 'Vos billets' : 'Votre billet'} pour ${order.title}`,
      html: page(`<p style="margin-top:0">${order.gift ? 'L’organisateur vous invite' : 'Merci pour votre achat'}, ${several ? 'vos places sont réservées' : 'votre place est réservée'}.${order.gift ? ' Vous n’avez rien à payer.' : ''}</p>
${ticketCard(order, this.config.getOrThrow<string>('WEB_ORIGIN'))}
<p>${order.reveal ? 'Ouvrez ce lien sur le téléphone que vous aurez à l’entrée, ou dans l’application 8Tickets. Il marchera ensuite même sans réseau. Pas de smartphone ? Présentez-vous au guichet avec votre numéro et cet e-mail.' : 'À l’entrée, montrez le QR code sur votre téléphone ou imprimé.'}</p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">${order.reveal ? SECURED : KEEP}</p>`),
    };
  }
}

/** Le type de billets a changé après l'achat : ce que le client avait gardé ne sert plus. */
@Injectable()
export class SecurityMail implements Mailable<MailedOrder> {
  constructor(private readonly config: ConfigService) {}

  render(o: MailedOrder) {
    const several = o.seats.length > 1;
    const vos = several ? 'Vos billets' : 'Votre billet';
    return {
      subject: `${vos} pour ${o.title} ${several ? 'changent' : 'change'}, à lire avant de venir`,
      html: page(`<p style="margin-top:0">${
        o.reveal
          ? `${vos} pour <b>${esc(o.title)}</b> ${several ? 'sont maintenant mieux protégés' : 'est maintenant mieux protégé'} contre les copies. <b>Le PDF, la capture d’écran ou la carte Wallet que vous avez gardés ne permettent plus d’entrer.</b>`
          : `${vos} pour <b>${esc(o.title)}</b> ${several ? 'ont' : 'a'} maintenant un QR code fixe. <b>Ouvrez ${several ? 'les' : 'le'} à nouveau : l’ancien QR code et le reçu ne permettent pas d’entrer.</b>`
      }</p>
<p>Vos places ne changent pas, et vous n’avez rien à payer.</p>
${ticketCard(o, this.config.getOrThrow<string>('WEB_ORIGIN'))}
<p>${o.reveal ? 'Ouvrez ce lien sur le téléphone que vous aurez à l’entrée, ou dans l’application 8Tickets. Pas de smartphone ? Présentez-vous au guichet avec votre numéro et cet e-mail.' : 'À l’entrée, montrez le QR code sur votre téléphone ou imprimé.'}</p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">${o.reveal ? SECURED : KEEP}</p>`),
    };
  }
}

/** Billets retrouvés : le code pour le site ou l'app, et les liens directs. */
@Injectable()
export class FindMail implements Mailable<{
  code: string;
  minutes: number;
  orders: MailedOrder[];
}> {
  constructor(private readonly config: ConfigService) {}

  render(data: { code: string; minutes: number; orders: MailedOrder[] }) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: `${data.code} : votre code pour retrouver vos billets`,
      html: page(`<p style="margin-top:0">Entrez ce code dans l’application ou sur le site 8Tickets :</p>
<p style="font-size:36px;font-weight:bold;letter-spacing:8px;color:#E31837;margin:24px 0">${data.code}</p>
<p>Il est valable ${data.minutes} minutes. Ne le donnez à personne : l’équipe 8Tickets ne vous le demandera jamais.</p>
<p>Vous pouvez aussi ouvrir directement :</p>
${data.orders.map((o) => ticketCard(o, site)).join('')}
<p style="margin-bottom:0;color:#6F5358;font-size:14px">${KEEP} Vous n’avez rien demandé ? Ignorez-le, vos billets restent valables.</p>`),
    };
  }
}

export const codeBlock = (code: string, minutes: number) =>
  `<p style="font-size:36px;font-weight:bold;letter-spacing:8px;color:#E31837;margin:24px 0">${code}</p>
<p>Il est valable ${minutes} minutes.`;

/** Quelqu'un veut porter ces billets sur un autre téléphone. */
@Injectable()
export class DeviceMail implements Mailable<{
  code: string;
  minutes: number;
  title: string;
}> {
  render(d: { code: string; minutes: number; title: string }) {
    return {
      subject: `${d.code} : votre code pour changer de téléphone`,
      html: page(`<p style="margin-top:0">Ce code met vos billets pour <b>${esc(d.title)}</b> sur un nouveau téléphone. L’ancien ne les affichera plus.</p>
${codeBlock(d.code, d.minutes)} Ne le donnez à personne : celui qui l’a prend vos billets.</p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Vous n’avez rien demandé ? Ignorez cet e-mail, vos billets restent où ils sont.</p>`),
    };
  }
}

/** Entrée au guichet, sans téléphone : l'agent demande ce code. */
@Injectable()
export class DeskMail implements Mailable<{
  code: string;
  minutes: number;
  title: string;
}> {
  render(d: { code: string; minutes: number; title: string }) {
    return {
      subject: `${d.code} : votre code pour le guichet`,
      html: page(`<p style="margin-top:0">Vous êtes au guichet de <b>${esc(d.title)}</b> ? Donnez ce code à l’agent pour entrer :</p>
${codeBlock(d.code, d.minutes)}</p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Vous n’êtes pas au guichet ? Ne donnez ce code à personne : quelqu’un essaie d’entrer à votre place.</p>`),
    };
  }
}

/** Un billet envoyé par quelqu'un. */
@Injectable()
export class TransferMail implements Mailable<
  MailedOrder & { from: string | null }
> {
  constructor(private readonly config: ConfigService) {}

  render(o: MailedOrder & { from: string | null }) {
    return {
      subject: `Un billet pour ${o.title} vous attend`,
      html: page(`<p style="margin-top:0">${o.from ? `<b>${esc(o.from)}</b>` : 'Quelqu’un'} vous envoie un billet. Ouvrez-le maintenant sur votre téléphone : tant que ce n’est pas fait, la personne qui l’a envoyé peut le reprendre.</p>
${ticketCard(o, this.config.getOrThrow<string>('WEB_ORIGIN'))}
<p style="margin-bottom:0;color:#6F5358;font-size:14px">${SECURED}</p>`),
    };
  }
}

/** Confirmation pour celui qui a envoyé son billet. */
@Injectable()
export class SentMail implements Mailable<{
  title: string;
  place: string;
  to: string;
}> {
  render(d: { title: string; place: string; to: string }) {
    return {
      subject: `Votre billet pour ${d.title} est parti`,
      html: page(`<p style="margin-top:0">Le billet <b>${esc(d.place)}</b> pour <b>${esc(d.title)}</b> a été envoyé à <b>${esc(d.to)}</b>. Il ne s’affiche plus sur votre téléphone.</p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Une erreur d’adresse ? Reprenez-le depuis votre billet, tant que l’autre personne ne l’a pas ouvert.</p>`),
    };
  }
}

/** Liste d'attente : des places sont disponibles. Rien n'est réservé, et on n'écrit qu'une fois. */
@Injectable()
export class WaitMail implements Mailable<{
  title: string;
  date: string;
  slug: string;
}> {
  constructor(private readonly config: ConfigService) {}

  render(d: { title: string; date: string; slug: string }) {
    const url = `${this.config.getOrThrow<string>('WEB_ORIGIN')}/evenement/${d.slug}`;
    return {
      subject: `Des places sont disponibles pour ${d.title}`,
      html: page(`<p style="margin-top:0">Vous nous avez demandé de vous prévenir : vous pouvez maintenant acheter vos places pour <b>${esc(d.title)}</b>.</p>
<p>${esc(d.date)}</p>
<p style="margin:28px 0 20px"><a href="${esc(url)}" style="${red}">Choisir mes places</a></p>
<p>Aucune place n’est réservée pour vous : les premiers arrivés sont les premiers servis.</p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Nous n’écrivons qu’une fois. S’il n’y a plus de places, inscrivez-vous à nouveau sur la page de l’événement.</p>`),
    };
  }
}

/** Message écrit par le super admin à un organisateur. Texte simple : aucun code n'y passe. */
@Injectable()
export class OrganizerMail implements Mailable<{
  name: string | null;
  title: string;
  body: string;
}> {
  constructor(private readonly config: ConfigService) {}

  render(d: { name: string | null; title: string; body: string }) {
    const url = `${this.config.getOrThrow<string>('WEB_ORIGIN')}/organisateur`;
    const text = d.body
      .split(/\n{2,}/)
      .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
      .join('\n');
    return {
      subject: d.title,
      html: page(`<p style="margin-top:0">Bonjour${d.name ? ` ${esc(d.name)}` : ''},</p>
${text}
<p style="margin:28px 0 20px"><a href="${esc(url)}" style="${red}">Ouvrir mon espace</a></p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Vous recevez cet e-mail parce que vous avez un compte organisateur 8Tickets.</p>`),
    };
  }
}
