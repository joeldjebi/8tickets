import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn } from 'class-validator';
import { sql } from 'drizzle-orm';
import { Public } from '../auth/auth.guard.js';
import { DB, type Database } from '../db/db.module.js';
import { appInstalls } from '../db/schema.js';

export class InstallDto {
  @IsIn(['ios', 'android'])
  platform: string;
}

/** L'app prévient à sa toute première ouverture. On compte, sans rien garder qui reconnaisse le téléphone. */
@Public()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('app/installs')
export class InstallsController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @HttpCode(200)
  @Post()
  async add(@Body() { platform }: InstallDto) {
    await this.db
      .insert(appInstalls)
      .values({ day: new Date().toISOString().slice(0, 10), platform })
      .onConflictDoUpdate({
        target: [appInstalls.day, appInstalls.platform],
        set: { count: sql`${appInstalls.count} + 1` },
      });
    return { ok: true };
  }
}
