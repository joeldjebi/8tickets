import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Mailable } from '@nestjs/mail';
import { esc, page, red } from '../mail/mails.js';

/** Demande d'avis, une seule fois par commande, à ceux qui n'ont pas l'app. */
@Injectable()
export class ReviewMail implements Mailable<{ title: string; token: string }> {
  constructor(private readonly config: ConfigService) {}

  render({ title, token }: { title: string; token: string }) {
    const url = `${this.config.getOrThrow<string>('WEB_ORIGIN')}/avis/${token}`;
    return {
      subject: `Comment était ${title} ?`,
      html: page(`<p style="margin-top:0">Vous étiez à <b>${esc(title)}</b>. Donnez une note et un mot à l’organisateur : cela prend une minute.</p>
<p style="margin:28px 0 20px"><a href="${esc(url)}" style="${red}">Donner mon avis</a></p>
<p style="margin-bottom:0;color:#6F5358;font-size:14px">Nous ne vous le demanderons qu’une fois. Ce lien est personnel, ne le partagez pas.</p>`),
    };
  }
}
