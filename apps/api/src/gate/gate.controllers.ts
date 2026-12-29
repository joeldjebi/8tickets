import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { Access, Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import {
  DeskDto,
  DeskEntryDto,
  GateDto,
  PinDto,
  SyncDto,
  UndoDto,
} from './gate.dto.js';
import { GateService } from './gate.service.js';

@Role('organizer')
@Access('assistant')
@Controller('organizer/events/:id/gates')
export class GatesController {
  constructor(
    private readonly gates: GateService,
    private readonly audit: AuditService,
  ) {}

  private note(
    user: CurrentUser,
    eventId: string,
    action: string,
    name?: string,
  ) {
    return this.audit.write(user, {
      topic: 'portes',
      action,
      organizationId: user.organizationId,
      eventId,
      changes: name ? [{ what: 'Accès', before: null, after: name }] : [],
    });
  }

  @Get()
  list(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.gates.list(user.organizationId!, id);
  }

  @Post()
  async create(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GateDto,
  ) {
    const done = await this.gates.create(user.organizationId!, id, dto);
    await this.note(user, id, 'Accès d’agent créé', dto.name);
    return done;
  }

  @HttpCode(200)
  @Post(':gate/release')
  async release(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('gate', ParseUUIDPipe) gate: string,
  ) {
    const done = await this.gates.release(user.organizationId!, id, gate);
    const { name } = done.gates.find((g) => g.id === gate) ?? {};
    await this.note(user, id, 'Accès d’agent libéré', name);
    return done;
  }

  @Delete(':gate')
  async revoke(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('gate', ParseUUIDPipe) gate: string,
  ) {
    const before = await this.gates.list(user.organizationId!, id);
    const done = await this.gates.revoke(user.organizationId!, id, gate);
    const { name } = before.gates.find((g) => g.id === gate) ?? {};
    if (name) await this.note(user, id, 'Accès d’agent coupé', name);
    return done;
  }
}

/** Le lien secret suffit : les agents n'ont pas de compte. */
@Public()
// Par lien et non par adresse IP : tous les agents partagent souvent le même réseau.
@Throttle({
  default: {
    limit: 300,
    ttl: 60_000,
    getTracker: (req: Record<string, any>) => `gate:${req.params.token}`,
  },
})
@Controller('gate')
export class GateController {
  constructor(private readonly gates: GateService) {}

  @HttpCode(200)
  @Post(':token')
  sync(@Param('token') token: string, @Body() dto: SyncDto) {
    return this.gates.sync(token, dto);
  }

  @HttpCode(200)
  @Post(':token/open')
  unlock(@Param('token') token: string, @Body() dto: PinDto) {
    return this.gates.unlock(token, dto.pin);
  }

  @HttpCode(200)
  @Post(':token/undo')
  undo(@Param('token') token: string, @Body() dto: UndoDto) {
    return this.gates.undo(token, dto);
  }

  @HttpCode(200)
  @Post(':token/desk')
  desk(@Param('token') token: string, @Body() dto: DeskDto) {
    return this.gates.desk(token, dto);
  }

  @HttpCode(200)
  @Post(':token/desk/:request')
  deskEntry(
    @Param('token') token: string,
    @Param('request', ParseUUIDPipe) request: string,
    @Body() dto: DeskEntryDto,
  ) {
    return this.gates.deskEntry(token, request, dto);
  }
}
