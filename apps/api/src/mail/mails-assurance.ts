import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Mailable } from '@nestjs/mail';
import { esc, page, red } from './mails.js';

const button = (url: string, text: string) =>
  `<p style="margin:28px 0 20px"><a href="${esc(url)}" style="${red}">${text}</a></p>`;
const small = 'margin-bottom:0;color:#6F5358;font-size:14px';

interface Welcome {
  name: string;
  email: string;
  token: string;
  hours: number;
}
/** À la compagnie d'assurance : de quoi créer son mot de passe. */
@Injectable()
export class InsurerMail implements Mailable<Welcome> {
  constructor(private readonly config: ConfigService) {}
  render(d: Welcome) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: 'Votre espace assurance sur 8Tickets',
      html: page(`<p style="margin-top:0">Bonjour,</p>
<p><b>${esc(d.name)}</b> peut maintenant assurer les billets vendus sur 8Tickets.</p>
<p>Dans votre espace, vous fixez votre taux et les cas remboursés, et vous répondez aux demandes des clients.</p>
<p style="background:#FCE8EB;border-radius:12px;padding:16px 18px">Votre adresse de connexion : <b>${esc(d.email)}</b><br>Votre mot de passe : <b>vous le choisissez vous-même</b>, avec ce bouton.</p>
${button(`${site}/invitation/${d.token}`, 'Choisir mon mot de passe')}
<p>Ensuite, connectez-vous quand vous voulez sur <a href="${site}/connexion" style="color:#B9122B">${site.replace(/^https?:\/\//, '')}/connexion</a>.</p>
<p style="${small}">Ce lien est personnel et valable ${d.hours} heures. Vous n’attendiez pas cet accès ? Ignorez cet e-mail.</p>`),
    };
  }
}

interface Ask {
  title: string;
  lines: string[];
  /** Page de l'espace à ouvrir. */
  path: string;
  button: string;
}
/** Une demande attend une réponse, de la compagnie ou de 8Tickets. */
@Injectable()
export class InsuranceMail implements Mailable<Ask> {
  constructor(private readonly config: ConfigService) {}
  render(d: Ask) {
    const site = this.config.getOrThrow<string>('WEB_ORIGIN');
    return {
      subject: d.title,
      html: page(`<p style="margin-top:0;font-size:20px;font-weight:bold">${esc(d.title)}</p>
${d.lines.map((l) => `<p>${esc(l)}</p>`).join('\n')}
${button(`${site}${d.path}`, d.button)}`),
    };
  }
}
