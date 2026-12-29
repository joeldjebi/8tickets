import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { Access, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { LiveService } from './live.service.js';

/** Entrées en direct des événements de l'organisateur. */
@Role('organizer')
@Access('assistant')
@Controller('organizer/events/:id/live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Get()
  get(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.live.event(id, user.organizationId!);
  }
}

/** Les mêmes, pour tous les événements. */
@Role('super_admin')
@Controller('admin/events/:id/live')
export class AdminLiveController {
  constructor(private readonly live: LiveService) {}

  @Get()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.live.event(id, null);
  }
}
