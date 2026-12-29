import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import {
  BlockDto,
  PartnerDto,
  PartnerScanDto,
  PartnerScansQuery,
  RevealDto,
} from './partners.dto.js';
import { PartnersService } from './partners.service.js';
import { PartnerScanService } from './scan.service.js';

/** Structures qui scannent avec leur propre app. */
@Role('super_admin')
@Controller('admin/partners')
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  @Get()
  list() {
    return this.partners.list();
  }

  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @Post()
  create(@User() me: CurrentUser, @Body() dto: PartnerDto) {
    return this.partners.create(me, dto);
  }

  @Put(':id')
  update(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PartnerDto,
  ) {
    return this.partners.update(me, id, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @HttpCode(200)
  @Post(':id/send')
  send(@User() me: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.partners.send(me, id);
  }

  @Throttle({ default: { limit: 30, ttl: 3_600_000 } })
  @HttpCode(200)
  @Post(':id/rotate')
  rotate(@User() me: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.partners.rotate(me, id);
  }

  @HttpCode(200)
  @Post(':id/block')
  block(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BlockDto,
  ) {
    return this.partners.block(me, id, dto.blocked);
  }

  /** Peu d'essais : c'est un mot de passe. */
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post(':id/key')
  reveal(
    @User() me: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RevealDto,
  ) {
    return this.partners.reveal(me, id, dto.password);
  }
}

/** Le lien reçu par e-mail. */
@Public()
@Throttle({ default: { limit: 30, ttl: 600_000 } })
@Controller('partner-links/:token')
export class PartnerLinkController {
  constructor(private readonly partners: PartnersService) {}

  @Get()
  read(@Param('token') token: string) {
    return this.partners.read(token);
  }

  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post()
  show(@Param('token') token: string) {
    return this.partners.show(token);
  }
}

/** Ce qui est donné aux partenaires : scanner, et relire ses scans. La clé remplace la connexion. */
@Public()
@Controller('partenaires')
export class PartnerScanController {
  constructor(private readonly scans: PartnerScanService) {}

  // Toutes les portes d'un partenaire passent souvent par un seul serveur.
  @Throttle({ default: { limit: 1200, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('scan')
  scan(
    @Headers('authorization') key: string | undefined,
    @Body() dto: PartnerScanDto,
  ) {
    return this.scans.scan(key, dto);
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get('scans')
  history(
    @Headers('authorization') key: string | undefined,
    @Query() query: PartnerScansQuery,
  ) {
    return this.scans.history(key, query);
  }
}
