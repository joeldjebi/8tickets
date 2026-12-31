import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuditService } from '../audit/audit.service.js';
import { Access, Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { scopeOf } from '../sell/sell.service.js';
import {
  BuyResaleDto,
  RefuseDto,
  ResaleOnDto,
  ResaleRulesDto,
  ResellDto,
} from './resale.dto.js';
import { ResalesService } from './resales.service.js';

/** Le vendeur, par le lien de sa commande, et l'acheteur. */
@Public()
@Controller()
export class ResalesPublicController {
  constructor(
    private readonly resales: ResalesService,
    private readonly orders: OrdersService,
  ) {}

  /** Tout ce qui est en revente en ce moment : la page « En revente » de l'app. */
  @Get('resales')
  all() {
    return this.orders.allResales();
  }

  @Get('events/:slug/resales')
  list(@Param('slug') slug: string) {
    return this.orders.resales(slug);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('events/:slug/resales/:id/order')
  buy(
    @Param('slug') slug: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BuyResaleDto,
  ) {
    return this.orders.createResale(slug, id, dto.replaces);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/resale')
  async ask(@Param('token') token: string, @Body() dto: ResellDto) {
    await this.resales.ask(token, dto);
    return this.orders.view(token);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('orders/:token/resale/withdraw')
  async withdraw(@Param('token') token: string, @Body() dto: ResellDto) {
    await this.resales.withdraw(token, dto.ref);
    return this.orders.view(token);
  }
}

@Role('super_admin')
@Controller('admin')
export class ResalesAdminController {
  constructor(
    private readonly resales: ResalesService,
    private readonly audit: AuditService,
  ) {}

  @Access('accountant')
  @Get('resales')
  overview() {
    return this.resales.overview();
  }

  @Put('resales/rules')
  setRules(@User() user: CurrentUser, @Body() dto: ResaleRulesDto) {
    return this.audit.settings(
      user,
      'paiement',
      'Règles de la revente changées',
      () => this.resales.setRules({ ...dto }),
    );
  }

  @HttpCode(200)
  @Post('resales/:id/confirm')
  async confirm(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.resales.confirm(user, id);
    return this.resales.overview();
  }

  @HttpCode(200)
  @Post('resales/:id/refuse')
  async refuse(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RefuseDto,
  ) {
    await this.resales.refuse(user, id, dto.reason);
    return this.resales.overview();
  }
}

/** L'interrupteur d'un événement : l'organisateur pour les siens, le super admin pour tous. */
@Role('organizer')
@Controller('organizer/events/:id/resale')
export class ResalesController {
  constructor(
    private readonly resales: ResalesService,
    private readonly audit: AuditService,
  ) {}

  @Access('assistant', 'accountant')
  @Get()
  get(@User() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.resales.event(scopeOf(user), id);
  }

  @Put()
  set(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { on }: ResaleOnDto,
  ) {
    return this.audit.event(
      user,
      id,
      'paiement',
      on ? 'Revente ouverte' : 'Revente fermée',
      () => this.resales.setEvent(scopeOf(user), id, on),
    );
  }
}
