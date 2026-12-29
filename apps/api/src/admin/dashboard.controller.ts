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
import {
  CommissionDto,
  FreeTicketsDto,
  PromosAllowedDto,
} from '../events/events.dto.js';
import { EventsService } from '../events/events.service.js';
import { DashboardService } from './dashboard.service.js';

@Role('super_admin')
@Controller('admin')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  @Access('accountant')
  @Get('events/:id/summary')
  eventSummary(@Param('id', ParseUUIDPipe) id: string) {
    return this.dashboard.eventSummary(id);
  }

  /** Taux de commission par défaut, en pourcentage (« 2.5 »). */
  @Access('accountant')
  @Get('commission')
  commission() {
    return this.dashboard.commission();
  }

  @Put('commission')
  setCommission(@User() user: CurrentUser, @Body() dto: CommissionDto) {
    return this.audit.settings(
      user,
      'commission',
      'Commission par défaut changée',
      () => this.dashboard.setCommission(dto.percent),
    );
  }

  /** Taux d'un organisateur ; `null` : il suit le taux par défaut. */
  @Put('organizers/:id/commission')
  setOrganizerCommission(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommissionDto,
  ) {
    return this.audit.structure(
      user,
      id,
      'commission',
      'Commission de l’organisateur changée',
      () => this.dashboard.setOrganizerCommission(id, dto.percent),
    );
  }

  /** Taux propre à un événement ; `null` : il suit celui de l'organisateur, sinon le taux par défaut. */
  @Put('events/:id/commission')
  setEventCommission(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommissionDto,
  ) {
    return this.audit.event(user, id, 'commission', 'Commission changée', () =>
      this.events.setCommission(id, dto.percent),
    );
  }

  /** Billets sans commission (invitations et papier) permis par événement. */
  @Access('accountant')
  @Get('free-tickets')
  freeTickets() {
    return this.dashboard.freeTickets();
  }

  @Put('free-tickets')
  setFreeTickets(@User() user: CurrentUser, @Body() dto: FreeTicketsDto) {
    return this.audit.settings(
      user,
      'commission',
      'Plafond général des billets sans commission changé',
      () => this.dashboard.setFreeTickets(dto.max),
    );
  }

  /** Plafond propre à un événement ; `null` : il suit le plafond général. */
  @Put('events/:id/free-tickets')
  setEventFreeTickets(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FreeTicketsDto,
  ) {
    return this.audit.event(
      user,
      id,
      'commission',
      'Plafond des billets sans commission changé',
      () => this.events.setFreeTickets(id, dto.max),
    );
  }

  /** Réductions des organisateurs : permises ou non, en général. */
  @Get('promos')
  promos() {
    return this.dashboard.promos();
  }

  @Put('promos')
  setPromos(@User() user: CurrentUser, @Body() dto: PromosAllowedDto) {
    return this.audit.settings(
      user,
      'prix',
      'Autorisation générale des réductions changée',
      () => this.dashboard.setPromos(dto.allowed),
    );
  }

  /** Propre à un événement ; `null` : il suit le réglage général. */
  @Put('events/:id/promos')
  setEventPromos(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PromosAllowedDto,
  ) {
    return this.audit.event(
      user,
      id,
      'prix',
      'Autorisation des réductions changée',
      () => this.events.setPromosAllowed(id, dto.allowed),
    );
  }
}
