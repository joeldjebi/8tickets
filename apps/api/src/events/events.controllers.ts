import { scopeOf } from '../sell/sell.service.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type {} from 'multer';
import { AuditService } from '../audit/audit.service.js';
import { Access, Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { TicketMailService } from '../orders/ticket-mail.service.js';
import { PushService } from '../push/push.service.js';
import { CoversService } from './covers.service.js';
import {
  CancelDto,
  EmailRuleDto,
  EventDto,
  FeaturedDto,
  MoveDto,
  PaperDto,
  PortesDto,
  PublishDto,
  RejectDto,
  SalesDto,
} from './events.dto.js';
import { EventsService } from './events.service.js';

@Public()
@Controller()
export class PublicController {
  constructor(
    private readonly events: EventsService,
    private readonly covers: CoversService,
  ) {}

  @Get('events')
  list() {
    return this.events.listPublic();
  }

  @Get('events/:slug')
  get(@Param('slug') slug: string) {
    return this.events.getPublic(slug);
  }

  @Get('covers/:file')
  cover(@Param('file') file: string, @Res() res: Response) {
    if (!/^[0-9a-z-]+\.(webp|svg)$/.test(file)) throw new NotFoundException();
    res.sendFile(
      file,
      {
        root: this.covers.dir,
        immutable: true,
        maxAge: '365d',
        headers: {
          'Content-Security-Policy':
            "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        },
      },
      (error) => {
        if (error && !res.headersSent)
          res.status(404).json({ statusCode: 404, message: 'Introuvable.' });
      },
    );
  }
}

@Role('organizer')
@Access('assistant')
@Controller('organizer/events')
export class OrganizerController {
  constructor(
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  @Access('assistant', 'accountant')
  @Get()
  list(@User() user: CurrentUser) {
    return this.events.listMine(user.organizationId!);
  }

  @Access('assistant', 'accountant')
  @Get(':id')
  get(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.events.detail(user.organizationId!, id);
  }

  @Post()
  async create(@User() user: CurrentUser, @Body() dto: EventDto) {
    const event = await this.events.create(user.organizationId!, dto);
    await this.audit.write(user, {
      topic: 'evenement',
      action: 'Événement créé',
      organizationId: user.organizationId,
      eventId: event.id,
    });
    return event;
  }

  @Put(':id')
  update(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EventDto,
  ) {
    return this.audit.event(user, id, 'evenement', 'Événement modifié', () =>
      this.events.update(user.organizationId!, id, dto),
    );
  }

  @HttpCode(200)
  @Post(':id/cover')
  @UseInterceptors(
    FileInterceptor('cover', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  cover(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.audit.event(user, id, 'evenement', 'Affiche changée', () =>
      this.events.setCover(user.organizationId!, id, file?.buffer),
    );
  }

  @HttpCode(200)
  @Post(':id/submit')
  submit(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishDto,
  ) {
    // Le super admin n'a personne à attendre : son événement passe en ligne.
    const mine = user.organizationId!;
    return user.role === 'super_admin'
      ? this.audit.event(user, id, 'evenement', 'Mis en ligne', () =>
          this.events.publishMine(mine, id, user.id, dto?.notify),
        )
      : this.audit.event(user, id, 'evenement', 'Envoyé pour validation', () =>
          this.events.submit(mine, id),
        );
  }

  @HttpCode(200)
  @Post(':id/withdraw')
  withdraw(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.audit.event(
      user,
      id,
      'evenement',
      'Retiré pour le modifier',
      () => this.events.withdraw(user.organizationId!, id),
    );
  }

  @HttpCode(200)
  @Post(':id/sales')
  sales(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SalesDto,
  ) {
    return this.audit.event(user, id, 'evenement', 'Vente réglée', () =>
      this.events.setSales(id, dto, user.organizationId!),
    );
  }

  /** Places gardées pour des billets papier. */
  @HttpCode(200)
  @Post(':id/paper')
  paper(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaperDto,
  ) {
    return this.audit.event(
      user,
      id,
      'evenement',
      'Places papier changées',
      () => this.events.setPaper(scopeOf(user), id, dto.paper),
    );
  }

  /** Entrées et sorties, et les catégories qui y passent. */
  @HttpCode(200)
  @Post(':id/portes')
  portes(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PortesDto,
  ) {
    return this.audit.event(
      user,
      id,
      'portes',
      'Entrées et sorties changées',
      () => this.events.setPortes(user.organizationId!, id, dto.portes),
    );
  }
}

@Role('admin')
@Controller('admin/events')
export class AdminController {
  constructor(
    private readonly events: EventsService,
    private readonly audit: AuditService,
    private readonly mails: TicketMailService,
    private readonly push: PushService,
  ) {}

  @Access('assistant', 'accountant')
  @Get()
  list(@User() user: CurrentUser) {
    return this.events.listForAdmin(user.organizationId);
  }

  @Access('assistant', 'accountant')
  @Get(':id')
  get(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.events.getForAdmin(user.organizationId, id);
  }

  @HttpCode(200)
  @Post(':id/publish')
  publish(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishDto,
  ) {
    return this.audit.event(user, id, 'evenement', 'Publié', () =>
      this.events.publish(id, user.id, dto?.notify),
    );
  }

  @HttpCode(200)
  @Post(':id/reject')
  reject(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectDto,
  ) {
    return this.audit.event(
      user,
      id,
      'evenement',
      'Refusé ou retiré du site',
      () => this.events.reject(id, user.id, dto.reason),
    );
  }

  @HttpCode(200)
  @Post(':id/sales')
  sales(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SalesDto,
  ) {
    return this.audit.event(user, id, 'evenement', 'Vente réglée', () =>
      this.events.setSales(id, dto),
    );
  }

  /** Met l'événement à la une de l'app, à la place du précédent. */
  @Role('super_admin')
  @HttpCode(200)
  @Post(':id/featured')
  featured(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FeaturedDto,
  ) {
    return this.audit.event(user, id, 'evenement', 'À la une', () =>
      this.events.setFeatured(id, dto.featured),
    );
  }

  /** Nouvelle date ou nouveau lieu, sans retirer l'événement : les billets vendus restent valables. */
  @Role('super_admin')
  @HttpCode(200)
  @Post(':id/move')
  move(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveDto,
  ) {
    return this.audit.event(user, id, 'evenement', 'Reporté ou déplacé', () =>
      this.events.reschedule(id, dto),
    );
  }

  /** E-mail de l'acheteur exigé ou non pour cet événement. */
  @Role('super_admin')
  @HttpCode(200)
  @Post(':id/email')
  email(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EmailRuleDto,
  ) {
    return this.audit.event(
      user,
      id,
      'evenement',
      'E-mail du client réglé',
      () => this.events.setEmailRequired(id, dto.required),
    );
  }

  /** Définitif : tous les billets sont refusés et tous les paiements sont à rembourser. */
  @Role('super_admin')
  @HttpCode(200)
  @Post(':id/cancel')
  async cancel(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelDto,
  ) {
    const done = await this.audit.event(user, id, 'evenement', 'Annulé', () =>
      this.events.cancel(id, dto.reason),
    );
    // Sans attendre : l'écran répond tout de suite, les messages partent derrière.
    void this.mails.tellCancelled();
    void this.push.run();
    return done;
  }
}
