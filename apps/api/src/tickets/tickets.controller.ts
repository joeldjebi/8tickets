import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../auth/auth.guard.js';
import { AppleWallet } from './apple.wallet.js';
import { GoogleWallet } from './google.wallet.js';
import { ticketsPdf } from './pdf.js';
import { TicketsService } from './tickets.service.js';

/** Le jeton secret de la commande suffit : l'acheteur n'a pas de compte. */
@Public()
// Par commande : le soir de l'événement, tout le public partage quelques adresses IP.
@Throttle({
  default: {
    limit: 60,
    ttl: 60_000,
    getTracker: (req: Record<string, any>) => `order:${req.params.token}`,
  },
})
@Controller('orders/:token/tickets')
export class TicketsController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly apple: AppleWallet,
    private readonly google: GoogleWallet,
  ) {}

  @Get()
  async formats(@Param('token') token: string) {
    // Une carte Wallet se copie : un billet renforcé n'en a pas.
    const { secured } = await this.tickets.screen(token);
    return {
      apple: !secured && this.apple.ready,
      google: !secured && this.google.ready,
    };
  }

  /** Pour l'écran du téléphone, à présenter à l'entrée. */
  @Get('screen')
  screen(@Param('token') token: string) {
    return this.tickets.screen(token);
  }

  @Get('pdf')
  async pdf(@Param('token') token: string, @Res() res: Response) {
    const set = await this.tickets.paid(token);
    const cover = await this.tickets.cover(set.event.coverFile);
    send(
      res,
      await ticketsPdf(set, cover),
      'application/pdf',
      'pdf',
      'attachment',
      set.secured ? 'recu' : 'billets',
    );
  }

  @Get('apple')
  async pass(@Param('token') token: string, @Res() res: Response) {
    if (!this.apple.ready) throw new NotFoundException();
    const set = await this.wallet(token);
    const cover = await this.tickets.cover(set.event.coverFile);
    const { body, type, ext } = await this.apple.build(set, cover);
    // « inline » : l'iPhone ouvre directement la fenêtre d'ajout.
    send(res, body, type, ext, 'inline');
  }

  @HttpCode(200)
  @Post('google')
  async googleLink(@Param('token') token: string) {
    if (!this.google.ready) throw new NotFoundException();
    return { url: await this.google.link(await this.wallet(token)) };
  }

  private async wallet(token: string) {
    const set = await this.tickets.paid(token);
    if (set.secured)
      throw new ConflictException(
        'Ce billet se montre dans 8Tickets, sur votre téléphone.',
      );
    return set;
  }
}

const send = (
  res: Response,
  body: Buffer,
  type: string,
  ext: string,
  how: 'inline' | 'attachment',
  name = 'billets',
) =>
  res
    .set({
      'Content-Type': type,
      'Content-Disposition': `${how}; filename="${name}-8tickets.${ext}"`,
      'Cache-Control': 'private, no-store',
    })
    .send(body);
