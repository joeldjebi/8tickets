import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { IsBoolean, IsInt, Max, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service.js';
import { Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { AnnounceService } from './announce.service.js';

const Whole =
  (what: string, min: number, max: number) => (target: object, key: string) => {
    const message = `${what} : entrez un nombre de ${min} à ${max}.`;
    IsInt({ message })(target, key);
    Min(min, { message })(target, key);
    Max(max, { message })(target, key);
  };

export class AnnounceDto {
  @IsBoolean()
  enabled: boolean;

  @Whole('Première heure', 0, 23)
  fromHour: number;

  @Whole('Dernière heure', 1, 24)
  toHour: number;

  @Whole('Attente', 0, 1440)
  waitMinutes: number;

  @Whole('Annonces par jour', 1, 24)
  perDay: number;
}

/** Notification envoyée seule quand un événement est validé. */
@Role('super_admin')
@Controller('admin/announcements')
export class AnnounceController {
  constructor(
    private readonly announce: AnnounceService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  overview() {
    return this.announce.overview();
  }

  @Put('rules')
  setRules(@User() user: CurrentUser, @Body() dto: AnnounceDto) {
    return this.audit.settings(
      user,
      'message',
      'Annonce des nouveaux événements réglée',
      () => this.announce.setRules(dto),
    );
  }

  @Delete(':id')
  async skip(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const done = await this.announce.skip(id);
    await this.audit.write(user, {
      topic: 'message',
      action: 'Annonce de l’événement annulée',
      eventId: id,
    });
    return done;
  }
}
