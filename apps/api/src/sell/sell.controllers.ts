import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Access, Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { Change } from '../db/schema.js';
import { EventsService } from '../events/events.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { calendar } from './calendar.js';
import { DuplicateService } from './duplicate.service.js';
import { GuestsService } from './guests.service.js';
import { papersPdf } from './papers.pdf.js';
import { PapersService } from './papers.service.js';
import {
  ActiveDto,
  ApplyPromoDto,
  DuplicateDto,
  GuestsDto,
  LinkDto,
  MarkDto,
  PapersDto,
  PromoDto,
  WaitDto,
} from './sell.dto.js';
import { scopeOf, SellService } from './sell.service.js';
import { WaitlistService } from './waitlist.service.js';

@Public()
@Controller()
export class SellPublicController {
  private readonly site: string;
  constructor(
    private readonly sell: SellService,
    private readonly orders: OrdersService,
    private readonly events: EventsService,
    private readonly waiting: WaitlistService,
    config: ConfigService,
  ) {
    this.site = config.getOrThrow<string>('WEB_ORIGIN');
  }

  /** Applique ou retire un code promo. Peu d'essais : un code ne se devine pas. */
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/promo')
  promo(@Param('token') token: string, @Body() dto: ApplyPromoDto) {
    return this.orders.promo(token, dto.code);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(200)
  @Post('links/:code')
  click(@Param('code') code: string) {
    return this.sell.click(code);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('events/:slug/waitlist')
  wait(@Param('slug') slug: string, @Body() dto: WaitDto) {
    return this.waiting.join(slug, dto.email, dto.token);
  }

  @Get('events/:slug/calendar.ics')
  async calendar(@Param('slug') slug: string, @Res() res: Response) {
    const event = await this.events.getPublic(slug);
    res
      .set({
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `inline; filename="${event.slug}.ics"`,
        'Cache-Control': 'no-cache',
      })
      .send(calendar(event, this.site));
  }
}

@Role('organizer')
@Access('assistant')
@Controller('organizer/events/:id')
export class SellController {
  constructor(
    private readonly sell: SellService,
    private readonly copies: DuplicateService,
    private readonly guests: GuestsService,
    private readonly papers: PapersService,
    private readonly tickets: TicketsService,
    private readonly audit: AuditService,
  ) {}

  private async note<T>(
    user: CurrentUser,
    eventId: string,
    done: Promise<T>,
    action: string,
    changes: [string, unknown][] = [],
    topic: 'evenement' | 'prix' = 'evenement',
  ) {
    const result = await done;
    await this.audit.write(user, {
      topic,
      action,
      // Un geste du super admin se voit dans l'historique de l'organisateur.
      organizationId: await this.audit.organization(eventId),
      eventId,
      changes: changes
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([what, v]): Change => ({
          what,
          before: null,
          after: String(v),
        })),
    });
    return result;
  }

  @Get('promotion')
  overview(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sell.overview(scopeOf(user), id);
  }

  /** Une remise touche à l'argent : réservé au responsable. */
  @Access()
  @Post('promos')
  createPromo(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PromoDto,
  ) {
    return this.note(
      user,
      id,
      this.sell.createPromo(user.organizationId!, id, dto),
      'Code promo créé',
      [
        ['Code', dto.code],
        [
          'Remise',
          dto.oneFree
            ? '1 acheté, 1 offert'
            : dto.percent
              ? `${dto.percent} %`
              : `${dto.amountXof} F par place`,
        ],
        ['Places au plus', dto.maxSeats],
        ['Catégories', dto.categories?.join(', ')],
      ],
      'prix',
    );
  }

  /** Une remise touche à l'argent : réservé au responsable. */
  @Access()
  @HttpCode(200)
  @Post('promos/:promo')
  setPromo(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('promo', ParseUUIDPipe) promo: string,
    @Body() dto: ActiveDto,
  ) {
    return this.note(
      user,
      id,
      this.sell.setPromo(scopeOf(user), id, promo, dto.active),
      dto.active ? 'Code promo remis en service' : 'Code promo arrêté',
      [],
      'prix',
    );
  }

  @Post('links')
  createLink(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkDto,
  ) {
    return this.note(
      user,
      id,
      this.sell.createLink(scopeOf(user), id, dto.name),
      'Lien de suivi créé',
      [['Lien', dto.name]],
    );
  }

  @Delete('links/:link')
  archiveLink(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('link', ParseUUIDPipe) link: string,
  ) {
    return this.note(
      user,
      id,
      this.sell.archiveLink(scopeOf(user), id, link),
      'Lien de suivi retiré',
    );
  }

  @Post('duplicate')
  duplicate(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DuplicateDto,
  ) {
    return this.note(
      user,
      id,
      this.copies.copy(user.organizationId!, id, dto.dates),
      'Événement copié',
      [['Nouvelles dates', dto.dates.length]],
    );
  }

  // ---------- Invitations ----------
  @Get('guests')
  listGuests(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.guests.list(scopeOf(user), id);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('guests')
  invite(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GuestsDto,
  ) {
    return this.note(
      user,
      id,
      this.guests.invite(scopeOf(user), id, dto),
      'Invitations envoyées',
      [['Personnes', dto.guests.length]],
    );
  }

  @Delete('guests/:guest')
  cancelGuest(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('guest', ParseUUIDPipe) guest: string,
  ) {
    return this.note(
      user,
      id,
      this.guests.cancel(scopeOf(user), id, guest),
      'Invitation annulée',
    );
  }

  // ---------- Billets papier ----------
  @Get('papers')
  listPapers(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.papers.list(scopeOf(user), id);
  }

  @Post('papers')
  createPapers(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PapersDto,
  ) {
    return this.note(
      user,
      id,
      this.papers.create(scopeOf(user), id, dto),
      'Billets papier créés',
      [['Lot', dto.label]],
    );
  }

  @HttpCode(200)
  @Post('papers/:batch')
  markPapers(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('batch', ParseUUIDPipe) batch: string,
    @Body() dto: MarkDto,
  ) {
    return this.note(
      user,
      id,
      this.papers.mark(scopeOf(user), id, batch, dto),
      'Billets papier mis à jour',
    );
  }

  @Get('papers/:batch/pdf')
  async papersPdf(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('batch', ParseUUIDPipe) batch: string,
    @Res() res: Response,
  ) {
    const sheet = await this.papers.sheet(scopeOf(user), id, batch);
    const cover = await this.tickets.cover(sheet.event.coverFile!);
    res
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition':
          'attachment; filename="billets-papier-8tickets.pdf"',
        'Cache-Control': 'private, no-store',
      })
      .send(await papersPdf(sheet, cover));
  }
}
