import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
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
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import type { Response } from 'express';
import type {} from 'multer';
import { AuditService } from '../audit/audit.service.js';
import { Trim } from '../auth/auth.dto.js';
import { Access, Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { sendFile } from '../common/sheet.js';
import { CoversService } from '../events/covers.service.js';
import {
  ConfirmDto,
  CreateOrderDto,
  FindDto,
  FoundDto,
  InstalmentDto,
  PayDto,
} from '../orders/orders.dto.js';
import { OrdersService } from '../orders/orders.service.js';
import { RetrievalService } from '../orders/retrieval.service.js';
import { PaymentsService } from './payments.service.js';
import { SimulatorProvider } from './simulator.provider.js';

class ProviderDto {
  @IsBoolean()
  enabled: boolean;
}
class MethodDto {
  @IsBoolean()
  enabled: boolean;

  @IsOptional()
  @IsString()
  provider?: string | null;
}
class LabelDto {
  @IsBoolean()
  showLabel: boolean;
}
class NameDto {
  @Trim()
  @IsString()
  @MaxLength(24, { message: 'Le nom : 24 caractères au maximum.' })
  name: string;
}
class OrderDto {
  @IsString({ each: true })
  @ArrayMaxSize(20)
  codes: string[];
}
class RequiredDto {
  @IsBoolean()
  required: boolean;
}
class SimulateDto {
  @IsIn(['success', 'failed'])
  status: 'success' | 'failed';
}

@Public()
@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
    private readonly simulator: SimulatorProvider,
    private readonly retrieval: RetrievalService,
    private readonly covers: CoversService,
  ) {}

  @Get('events/:slug/seats')
  seats(@Param('slug') slug: string) {
    return this.orders.taken(slug);
  }

  @Get('payments/options')
  options() {
    return this.payments.options();
  }

  @SkipThrottle()
  @Get('payments/logos/:file')
  logo(@Param('file') file: string, @Res() res: Response) {
    if (!/^[0-9a-f-]+\.webp$/.test(file)) throw new NotFoundException();
    res.sendFile(
      file,
      { root: this.covers.logos, immutable: true, maxAge: '365d' },
      (error) => {
        if (error && !res.headersSent)
          res.status(404).json({ statusCode: 404, message: 'Introuvable.' });
      },
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('orders')
  create(@Body() dto: CreateOrderDto) {
    return this.orders.create(dto);
  }

  /** Billet perdu : un code part à l'adresse donnée à l'achat. */
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  @HttpCode(200)
  @Post('retrievals')
  find(@Body() dto: FindDto) {
    return this.retrieval.request(dto.contact);
  }

  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @HttpCode(200)
  @Post('retrievals/:id')
  found(@Param('id', ParseUUIDPipe) id: string, @Body() dto: FoundDto) {
    return this.retrieval.open(id, dto.code, dto.key);
  }

  @Get('orders/:token')
  view(@Param('token') token: string) {
    return this.orders.view(token);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/pay')
  pay(@Param('token') token: string, @Body() dto: PayDto) {
    return this.payments.start(token, dto);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/instalments')
  instalment(@Param('token') token: string, @Body() dto: InstalmentDto) {
    return this.payments.startInstalment(token, dto);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/instalments/quit')
  quit(@Param('token') token: string) {
    return this.payments.quitPlan(token);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/instalments/keep')
  keep(@Param('token') token: string) {
    return this.payments.keepPlan(token);
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/confirm')
  confirm(@Param('token') token: string, @Body() dto: ConfirmDto) {
    return this.payments.confirm(token, dto.reference);
  }

  @SkipThrottle()
  @HttpCode(200)
  @Post('payments/callback/:provider/:ref/:signature')
  callback(
    @Param('provider') provider: string,
    @Param('ref') ref: string,
    @Param('signature') signature: string,
    @Body() body: unknown,
  ) {
    return this.payments.callback(provider, ref, signature, body);
  }

  @HttpCode(200)
  @Post('payments/simulator/:ref')
  simulate(@Param('ref') ref: string, @Body() dto: SimulateDto) {
    return { url: this.simulator.finish(ref, dto.status) };
  }
}

class RefundsQuery {
  @IsOptional()
  @IsIn(['due', 'done'])
  view?: 'due' | 'done';

  @IsOptional()
  @IsUUID()
  event?: string;

  @IsOptional()
  @IsIn(['xlsx', 'csv'])
  format?: 'xlsx' | 'csv';
}
class RefundedDto {
  @IsUUID(undefined, { each: true })
  @ArrayMinSize(1, { message: 'Choisissez au moins un remboursement.' })
  @ArrayMaxSize(1000)
  ids: string[];

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(80)
  reference?: string;
}

@Role('super_admin')
@Controller('admin/payments')
export class PaymentsAdminController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly audit: AuditService,
  ) {}

  private change<T>(user: CurrentUser, run: () => Promise<T>) {
    return this.audit.settings(user, 'paiement', 'Paiements réglés', run);
  }

  @Get()
  settings() {
    return this.payments.settings();
  }

  @Put('providers/:code')
  provider(
    @User() user: CurrentUser,
    @Param('code') code: string,
    @Body() dto: ProviderDto,
  ) {
    return this.change(user, () =>
      this.payments.setProvider(code, dto.enabled),
    );
  }

  @Put('providers/:code/methods/:method')
  providerMethod(
    @User() user: CurrentUser,
    @Param('code') code: string,
    @Param('method') method: string,
    @Body() dto: ProviderDto,
  ) {
    return this.change(user, () =>
      this.payments.setProviderMethod(code, method, dto.enabled),
    );
  }

  @Put('display')
  display(@User() user: CurrentUser, @Body() dto: LabelDto) {
    return this.change(user, () => this.payments.setShowLabel(dto.showLabel));
  }

  @Put('order')
  order(@User() user: CurrentUser, @Body() dto: OrderDto) {
    return this.change(user, () => this.payments.setOrder(dto.codes));
  }

  @Put('methods/:method/name')
  name(
    @User() user: CurrentUser,
    @Param('method') method: string,
    @Body() dto: NameDto,
  ) {
    return this.change(user, () => this.payments.setName(method, dto.name));
  }

  @HttpCode(200)
  @Post('methods/:method/logo')
  @UseInterceptors(
    FileInterceptor('logo', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  logo(
    @User() user: CurrentUser,
    @Param('method') method: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.change(user, () => this.payments.setLogo(method, file?.buffer));
  }

  @Delete('methods/:method/logo')
  noLogo(@User() user: CurrentUser, @Param('method') method: string) {
    return this.change(user, () =>
      this.payments.setLogo(method, undefined, true),
    );
  }

  @Put('methods/:method')
  method(
    @User() user: CurrentUser,
    @Param('method') method: string,
    @Body() dto: MethodDto,
  ) {
    return this.change(user, () =>
      this.payments.setMethod(method, dto.enabled, dto.provider ?? null),
    );
  }

  @Put('email')
  email(@User() user: CurrentUser, @Body() dto: RequiredDto) {
    return this.change(user, () =>
      this.payments.setEmailRequired(dto.required),
    );
  }

  @Access('accountant')
  @Get('refunds')
  refunds(@Query() { view, event }: RefundsQuery) {
    return this.payments.refunds({ done: view === 'done', event });
  }

  @Access('accountant')
  @Get('refunds/export')
  async file(
    @Query() { view, event, format }: RefundsQuery,
    @Res() res: Response,
  ) {
    const done = view === 'done';
    sendFile(res, await this.payments.refundsFile({ done, event }, format));
  }

  @Access('accountant')
  @HttpCode(200)
  @Post('refunds/done')
  refunded(@User() user: CurrentUser, @Body() dto: RefundedDto) {
    return this.payments.markRefunded(user, dto.ids, dto.reference);
  }

  @HttpCode(200)
  @Post('refunds/:id/undo')
  undo(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.payments.undoRefund(user, id);
  }
}
