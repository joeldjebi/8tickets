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
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsIn, IsString, Length, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { Email, Trim } from '../auth/auth.dto.js';
import { COOKIE, Public, Role, User } from '../auth/auth.guard.js';
import { SESSION_MS, type CurrentUser } from '../auth/auth.service.js';
import type { Access } from '../db/schema.js';
import { TeamService } from './team.service.js';

class AccessDto {
  @IsIn(['owner', 'assistant', 'accountant'], {
    message: 'Choisissez un rôle.',
  })
  access: Access;
}
class InviteDto extends AccessDto {
  @Email()
  @IsEmail({}, { message: 'Entrez une adresse e-mail valide.' })
  @MaxLength(200)
  email: string;
}
class AcceptDto {
  @Trim()
  @IsString()
  @Length(2, 80, { message: 'Entrez votre nom.' })
  name: string;

  @IsString()
  @Length(10, 200, {
    message: 'Le mot de passe doit contenir au moins 10 caractères.',
  })
  password: string;
}

/** Réservé aux responsables, et au super admin pour l'équipe 8Tickets. */
@Role('organizer', 'insurer')
@Controller('team')
export class TeamController {
  constructor(private readonly team: TeamService) {}

  @Get()
  list(@User() me: CurrentUser) {
    return this.team.list(me);
  }

  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @Post('invitations')
  invite(@User() me: CurrentUser, @Body() dto: InviteDto) {
    return this.team.invite(me, dto.email, dto.access);
  }

  @Delete('invitations/:id')
  uninvite(@User() me: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.team.uninvite(me, id);
  }

  @Put(':id')
  access(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AccessDto,
  ) {
    return this.team.setAccess(me, id, dto.access);
  }

  @Delete(':id')
  remove(@User() me: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.team.remove(me, id);
  }
}

@Public()
@Throttle({ default: { limit: 30, ttl: 600_000 } })
@Controller('invitations/:token')
export class InvitationController {
  private readonly secure: boolean;
  constructor(
    private readonly team: TeamService,
    config: ConfigService,
  ) {
    this.secure = config.getOrThrow<string>('WEB_ORIGIN').startsWith('https:');
  }

  @Get()
  read(@Param('token') token: string) {
    return this.team.read(token);
  }

  @HttpCode(200)
  @Post()
  async accept(
    @Param('token') token: string,
    @Body() dto: AcceptDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.cookie(COOKIE, await this.team.accept(token, dto.name, dto.password), {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secure,
      path: '/',
      maxAge: SESSION_MS,
    });
    return { ok: true };
  }
}
