import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { Access, Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { ReviewDto, ReviewQuery } from './reviews.dto.js';
import { ReviewsService } from './reviews.service.js';

/** L'avis de celui qui a ce billet : son lien secret l'identifie. */
@Public()
@Controller('orders/:token/review')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  read(@Param('token') token: string) {
    return this.reviews.read(token);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Put()
  write(@Param('token') token: string, @Body() dto: ReviewDto) {
    return this.reviews.write(token, dto);
  }
}

@Role('organizer')
@Access('assistant')
@Controller('organizer/reviews')
export class OrganizerReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  list(@User() user: CurrentUser, @Query() q: ReviewQuery) {
    return this.reviews.list({ ...q, org: user.organizationId! }, false);
  }
}

@Role('super_admin')
@Controller('admin/reviews')
export class AdminReviewsController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly audit: AuditService,
  ) {}

  private async set(user: CurrentUser, id: string, hidden: boolean) {
    const { eventId } = await this.reviews.hide(id, hidden);
    await this.audit.write(user, {
      topic: 'evenement',
      action: hidden ? 'Avis masqué' : 'Avis remis',
      organizationId: await this.audit.organization(eventId),
      eventId,
    });
    return { ok: true };
  }

  @Get()
  list(@Query() q: ReviewQuery) {
    return this.reviews.list(q, true);
  }

  @HttpCode(200)
  @Post(':id/hide')
  hide(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.set(user, id, true);
  }

  @HttpCode(200)
  @Post(':id/show')
  show(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.set(user, id, false);
  }
}
