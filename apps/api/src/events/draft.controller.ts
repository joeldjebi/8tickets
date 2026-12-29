import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Put,
} from '@nestjs/common';
import { IsObject } from 'class-validator';
import { eq } from 'drizzle-orm';
import { Access, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { DB, type Database } from '../db/db.module.js';
import { eventDrafts } from '../db/schema.js';

/** Une dizaine de réponses courtes tient largement dedans. */
const MAX = 6000;

export class DraftDto {
  @IsObject({ message: 'Réponses illisibles.' })
  answers: Record<string, unknown>;
}

/**
 * Création par questions : garde les réponses de chacun, pour reprendre sur un autre appareil.
 * Rien n'est vérifié ici : l'événement l'est à sa création.
 */
@Role('organizer')
@Access('assistant')
@Controller('organizer/draft')
export class DraftController {
  constructor(@Inject(DB) private readonly db: Database) {}

  @Get()
  async get(@User() user: CurrentUser) {
    const [row] = await this.db
      .select({ answers: eventDrafts.answers })
      .from(eventDrafts)
      .where(eq(eventDrafts.userId, user.id));
    return { answers: row?.answers ?? null };
  }

  @Put()
  async save(@User() user: CurrentUser, @Body() { answers }: DraftDto) {
    if (JSON.stringify(answers).length > MAX)
      throw new BadRequestException('Réponses trop longues.');
    const updatedAt = new Date();
    await this.db
      .insert(eventDrafts)
      .values({ userId: user.id, answers, updatedAt })
      .onConflictDoUpdate({
        target: eventDrafts.userId,
        set: { answers, updatedAt },
      });
    return { ok: true };
  }

  @HttpCode(200)
  @Delete()
  async clear(@User() user: CurrentUser) {
    await this.db.delete(eventDrafts).where(eq(eventDrafts.userId, user.id));
    return { ok: true };
  }
}
