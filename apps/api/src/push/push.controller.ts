import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, Matches } from 'class-validator';
import { Public } from '../auth/auth.guard.js';
import { PushService } from './push.service.js';

export class PushDto {
  @Matches(/^[\w:.-]{20,4096}$/)
  token: string;

  @IsIn(['ios', 'android'])
  platform: string;
}

/** L'app donne l'adresse de ce téléphone. Le lien secret prouve que la commande est la sienne. */
@Public()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
@Controller('orders/:token/push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @HttpCode(200)
  @Post()
  register(@Param('token') token: string, @Body() dto: PushDto) {
    return this.push.register(token, dto.token, dto.platform);
  }
}
