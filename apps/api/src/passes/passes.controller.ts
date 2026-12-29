import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { DB, type Database } from '../db/db.module.js';
import { EventsService } from '../events/events.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import {
  DeviceDto,
  EventProtectionDto,
  ProtectionDto,
  SendDto,
  SignedDto,
} from './passes.dto.js';
import { PassesService } from './passes.service.js';
import { defaultProtection, setDefaultProtection } from './protection.js';

/** Gestes du porteur d'un billet renforcé. Son lien secret l'identifie, son téléphone signe. */
@Public()
@Throttle({
  default: {
    limit: 20,
    ttl: 60_000,
    getTracker: (req: Record<string, any>) => `porteur:${req.params.token}`,
  },
})
@Controller('orders/:token')
export class PassesController {
  constructor(
    private readonly passes: PassesService,
    private readonly tickets: TicketsService,
  ) {}

  @HttpCode(200)
  @Post('device')
  async device(@Param('token') token: string, @Body() dto: DeviceDto) {
    await this.passes.device(token, dto);
    return this.tickets.screen(token);
  }

  @HttpCode(200)
  @Post('device/code')
  code(@Param('token') token: string) {
    return this.passes.deviceCode(token);
  }

  @HttpCode(200)
  @Post('send')
  async send(@Param('token') token: string, @Body() dto: SendDto) {
    await this.passes.send(token, dto);
    return this.tickets.screen(token);
  }

  @HttpCode(200)
  @Post('take-back')
  async takeBack(@Param('token') token: string, @Body() dto: SignedDto) {
    await this.passes.takeBack(token, dto);
    return this.tickets.screen(token);
  }
}

@Role('super_admin')
@Controller('admin')
export class ProtectionController {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  @Get('protection')
  get() {
    return defaultProtection(this.db);
  }

  @Put('protection')
  set(@User() user: CurrentUser, @Body() dto: ProtectionDto) {
    return this.audit.settings(
      user,
      'evenement',
      'Protection des billets changée',
      () => setDefaultProtection(this.db, dto),
    );
  }

  @HttpCode(200)
  @Post('events/:id/protection')
  event(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EventProtectionDto,
  ) {
    return this.audit.event(
      user,
      id,
      'evenement',
      'Protection des billets changée',
      () => this.events.setProtection(id, dto),
    );
  }
}
