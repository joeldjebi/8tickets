import { Controller, Get, Global, Module, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Trim } from '../auth/auth.dto.js';
import { Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { AuditService } from './audit.service.js';

class AuditQuery {
  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Matches(/^[a-z]{1,20}$/)
  topic?: string;

  @IsOptional()
  @IsUUID()
  org?: string;

  @IsOptional()
  @IsUUID()
  event?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;
}

@Role('super_admin')
@Controller('admin/audit')
export class AuditAdminController {
  constructor(private readonly audit: AuditService) {}
  @Get()
  list(@Query() q: AuditQuery) {
    return this.audit.list(q);
  }
}

@Role('organizer')
@Controller('organizer/audit')
export class AuditOrganizerController {
  constructor(private readonly audit: AuditService) {}
  @Get()
  list(@User() user: CurrentUser, @Query() q: AuditQuery) {
    return this.audit.list(q, user.organizationId!);
  }
}

/** Partout : chaque geste sensible s'y note. */
@Global()
@Module({
  controllers: [AuditAdminController, AuditOrganizerController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
