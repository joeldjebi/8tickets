import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import { ExportQuery, ReportQuery } from '../admin/reports.dto.js';
import { Trim } from '../auth/auth.dto.js';
import { Access, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { sendFile } from '../common/sheet.js';
import { PAY_METHODS, PayoutsService } from './payouts.service.js';
import { receiptPdf } from './receipt.js';

class PayoutDto {
  @IsUUID(undefined, { message: 'Choisissez l’événement.' })
  eventId: string;

  @IsInt({ message: 'Entrez un montant en francs, sans virgule.' })
  @Min(1, { message: 'Entrez un montant.' })
  @Max(2_000_000_000)
  amountXof: number;

  @IsIn(Object.keys(PAY_METHODS), { message: 'Choisissez le moyen utilisé.' })
  method: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  reference?: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(300)
  note?: string;

  @Matches(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, {
    message: 'Entrez la date du versement.',
  })
  paidOn: string;
}
class ReasonDto {
  @Trim()
  @IsString()
  @Length(5, 300, { message: 'Expliquez pourquoi, en quelques mots.' })
  reason: string;
}

const pdf = async (res: Response, payout: Parameters<typeof receiptPdf>[0]) =>
  res
    .set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="recu-${payout.number}.pdf"`,
      'Cache-Control': 'private, no-store',
    })
    .send(await receiptPdf(payout));

@Role('super_admin')
@Access('accountant')
@Controller('admin/payouts')
export class PayoutsAdminController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get()
  overview(@Query() { org }: ReportQuery) {
    return this.payouts.overview(org);
  }

  @Get('export')
  async export(@Query() { format, org }: ExportQuery, @Res() res: Response) {
    sendFile(res, await this.payouts.file(format, org));
  }

  @Post()
  create(@User() user: CurrentUser, @Body() dto: PayoutDto) {
    return this.payouts.create(user, dto);
  }

  /** Défaire un versement : le super admin seul. */
  @Access()
  @HttpCode(200)
  @Post(':id/cancel')
  cancel(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.payouts.cancel(user, id, dto.reason);
  }

  @Get(':id/receipt')
  async receipt(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await pdf(res, await this.payouts.one(id));
  }
}

@Role('organizer')
@Access('accountant')
@Controller('organizer/payouts')
export class PayoutsOrganizerController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get()
  async overview(@User() user: CurrentUser) {
    const all = await this.payouts.overview(user.organizationId!);
    // Le nom de l'employé reste chez 8Tickets.
    return { ...all, list: all.list.map((p) => ({ ...p, by: null })) };
  }

  @Get('export')
  async export(
    @User() user: CurrentUser,
    @Query() { format }: ExportQuery,
    @Res() res: Response,
  ) {
    sendFile(res, await this.payouts.file(format, user.organizationId!));
  }

  @Get(':id/receipt')
  async receipt(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    await pdf(res, await this.payouts.one(id, user.organizationId!));
  }
}
