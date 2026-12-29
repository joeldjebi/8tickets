import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { PushDto } from '../push/push.controller.js';
import {
  MessageDto,
  MessageQuery,
  MessagesDto,
  NewsOffDto,
} from './messages.dto.js';
import { MessagesService } from './messages.service.js';

/** Notifications et e-mails écrits par le super admin. */
@Role('super_admin')
@Controller('admin/messages')
export class MessagesController {
  constructor(
    private readonly messages: MessagesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Query() q: MessageQuery) {
    return this.messages.list(q);
  }

  /** Acheteurs qui ont l'app, ou organisateurs, à choisir un par un. */
  @Get('people')
  people(@Query() q: MessageQuery) {
    return this.messages.people(q.channel, q.q ?? '');
  }

  /** Combien de destinataires, sans rien enregistrer. */
  @HttpCode(200)
  @Post('preview')
  preview(@Body() dto: MessagesDto) {
    return this.messages.preview(dto.messages);
  }

  @Post()
  async create(@User() user: CurrentUser, @Body() dto: MessagesDto) {
    const done = await this.messages.create(user.id, dto.messages);
    for (const m of dto.messages)
      await this.audit.write(user, {
        topic: 'message',
        action: 'Message envoyé ou programmé',
        changes: [{ what: 'Titre', before: null, after: m.title }],
      });
    return done;
  }

  @Get(':id')
  one(@Param('id', ParseUUIDPipe) id: string) {
    return this.messages.one(id);
  }

  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MessageDto) {
    return this.messages.update(id, dto);
  }

  /** Annule un envoi programmé ; il reste dans la liste. */
  @Delete(':id')
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.messages.cancel(id);
  }
}

/** Le réglage « Recevoir les nouveautés » de l'app. Aucun achat n'est nécessaire. */
@Public()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('news')
export class NewsController {
  constructor(private readonly messages: MessagesService) {}

  @HttpCode(200)
  @Post()
  on(@Body() dto: PushDto) {
    return this.messages.follow(dto.token, dto.platform);
  }

  /** L'adresse est dans le corps : elle ne finit pas dans les journaux du serveur. */
  @HttpCode(200)
  @Post('off')
  off(@Body() dto: NewsOffDto) {
    return this.messages.unfollow(dto.token);
  }
}
