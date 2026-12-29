import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { Access, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { scopeOf } from '../sell/sell.service.js';
import { EventRulesDto, ModesDto, RulesDto } from './instalments.dto.js';
import { InstalmentsService } from './instalments.service.js';

/** Règles générales, règles d'un événement, et suivi de tout. */
@Role('super_admin')
@Controller('admin')
export class InstalmentsAdminController {
  constructor(
    private readonly instalments: InstalmentsService,
    private readonly audit: AuditService,
  ) {}

  @Access('accountant')
  @Get('instalments')
  async overview() {
    const [rules, follow] = await Promise.all([
      this.instalments.rules(),
      this.instalments.follow({}),
    ]);
    return { rules, ...follow };
  }

  @Put('instalments/rules')
  setRules(@User() user: CurrentUser, @Body() dto: RulesDto) {
    return this.audit.settings(
      user,
      'paiement',
      'Règles du paiement en plusieurs fois changées',
      () => this.instalments.setRules(dto),
    );
  }

  @Put('events/:id/instalments')
  setEventRules(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EventRulesDto,
  ) {
    return this.audit.event(
      user,
      id,
      'paiement',
      'Règles du paiement en plusieurs fois changées',
      () => this.instalments.setEventRules(id, dto.rules),
    );
  }
}

@Role('organizer')
@Controller('organizer')
export class InstalmentsController {
  constructor(
    private readonly instalments: InstalmentsService,
    private readonly audit: AuditService,
  ) {}

  @Access('assistant', 'accountant')
  @Get('events/:id/instalments')
  event(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.instalments.event(scopeOf(user), id);
  }

  /** Change la façon d'encaisser : réservé au responsable. */
  @Put('events/:id/instalments')
  setModes(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModesDto,
  ) {
    return this.audit.event(
      user,
      id,
      'paiement',
      'Paiement en plusieurs fois réglé',
      () => this.instalments.setModes(scopeOf(user), id, dto.modes),
    );
  }
}
