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
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type {} from 'multer';
import { AuditService } from '../audit/audit.service.js';
import { Access, Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { ClaimsService } from './claims.service.js';
import {
  ClaimDto,
  ClaimRefDto,
  InsuranceRulesDto,
  InsurerDto,
  MoveDto,
  OfferDto,
  OnDto,
  PageDto,
  ReasonDto,
} from './insurance.dto.js';
import { InsurersService } from './insurers.service.js';

/** Le client, par le lien de sa commande. */
@Public()
@Controller('orders/:token')
export class InsurancePublicController {
  constructor(
    private readonly claims: ClaimsService,
    private readonly orders: OrdersService,
  ) {}

  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @HttpCode(200)
  @Post('insurance')
  insure(@Param('token') token: string, @Body() { on }: OnDto) {
    return this.orders.insure(token, on);
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @HttpCode(200)
  @Post('claims')
  @UseInterceptors(
    FileInterceptor('proof', {
      limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 10 },
    }),
  )
  async ask(
    @Param('token') token: string,
    @Body() dto: ClaimDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    await this.claims.ask(token, dto, file?.buffer);
    return this.orders.view(token);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('claims/cancel')
  async cancel(@Param('token') token: string, @Body() { ref }: ClaimRefDto) {
    await this.claims.cancel(token, ref);
    return this.orders.view(token);
  }
}

@Role('super_admin')
@Controller('admin')
export class InsuranceAdminController {
  constructor(
    private readonly insurers: InsurersService,
    private readonly audit: AuditService,
  ) {}

  @Get('insurance')
  overview() {
    return this.insurers.overview();
  }

  @Put('insurance/rules')
  rules(@User() me: CurrentUser, @Body() dto: InsuranceRulesDto) {
    return this.audit.settings(
      me,
      'assurance',
      'Règles de l’assurance changées',
      () => this.insurers.setRules({ ...dto }),
    );
  }

  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @Post('insurers')
  create(@User() me: CurrentUser, @Body() dto: InsurerDto) {
    return this.insurers.create(me, dto);
  }

  @Put('insurers/:id')
  update(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InsurerDto,
  ) {
    return this.insurers.update(me, id, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @HttpCode(200)
  @Post('insurers/:id/send')
  send(@Param('id', ParseUUIDPipe) id: string) {
    return this.insurers.send(id);
  }

  @Put('insurers/:id/on')
  pause(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { on }: OnDto,
  ) {
    return this.insurers.pause(me, id, on);
  }

  @Get('insurers/:id/money')
  money(@Param('id', ParseUUIDPipe) id: string) {
    return this.insurers.money(id);
  }

  @HttpCode(200)
  @Post('insurers/:id/money')
  move(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveDto,
  ) {
    return this.insurers.move(me, id, dto);
  }

  @HttpCode(200)
  @Post('insurers/:id/money/:move/cancel')
  undo(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('move', ParseUUIDPipe) move: string,
  ) {
    return this.insurers.undoMove(me, id, move);
  }

  @Get('events/:id/insurance')
  event(@Param('id', ParseUUIDPipe) id: string) {
    return this.insurers.event(id);
  }

  @Put('events/:id/insurance')
  setEvent(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { on }: OnDto,
  ) {
    return this.audit.event(
      me,
      id,
      'assurance',
      on ? 'Assurance proposée' : 'Assurance coupée',
      () => this.insurers.setEvent(id, on),
    );
  }
}

/** L'espace d'une compagnie. L'assistant répond aux demandes ; l'offre est au responsable. */
@Role('insurer')
@Controller('insurer')
export class InsurerController {
  constructor(
    private readonly insurers: InsurersService,
    private readonly claims: ClaimsService,
  ) {}

  @Access('assistant')
  @Get('overview')
  overview(@User() me: CurrentUser) {
    return this.claims.overview(me.insurerId!);
  }

  @Get('offer')
  offer(@User() me: CurrentUser) {
    return this.insurers.offer(me.insurerId!);
  }

  @Put('offer')
  setOffer(@User() me: CurrentUser, @Body() dto: OfferDto) {
    return this.insurers.setOffer(me, me.insurerId!, dto);
  }

  @Access('assistant')
  @Get('tickets')
  tickets(@User() me: CurrentUser, @Query() { page }: PageDto) {
    return this.claims.tickets(me.insurerId!, page);
  }

  @Get('money')
  money(@User() me: CurrentUser) {
    return this.insurers.money(me.insurerId!);
  }

  @Access('assistant')
  @Get('claims')
  list(@User() me: CurrentUser) {
    return this.claims.list(me.insurerId!);
  }

  @Access('assistant')
  @Get('claims/:id/proof')
  async proof(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const { data, type } = await this.claims.proof(me.insurerId!, id);
    const pdf = type === 'application/pdf';
    res
      .set({
        'Content-Type': type,
        // Un PDF vient d'un inconnu : il s'enregistre, il ne s'ouvre pas dans le site.
        'Content-Disposition': `${pdf ? 'attachment' : 'inline'}; filename="justificatif.${pdf ? 'pdf' : 'jpg'}"`,
        'Cache-Control': 'private, no-store',
      })
      .send(data);
  }

  @Access('assistant')
  @HttpCode(200)
  @Post('claims/:id/accept')
  accept(@User() me: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.claims.accept(me, id);
  }

  @Access('assistant')
  @HttpCode(200)
  @Post('claims/:id/refuse')
  refuse(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { reason }: ReasonDto,
  ) {
    return this.claims.refuse(me, id, reason);
  }

  @Access('assistant')
  @HttpCode(200)
  @Post('claims/:id/resell')
  resell(@User() me: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.claims.resell(me, id);
  }

  @Access('assistant')
  @HttpCode(200)
  @Post('claims/:id/resell/stop')
  stop(@User() me: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.claims.stopResale(me, id);
  }
}
