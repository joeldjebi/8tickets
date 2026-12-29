import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type {} from 'multer';
import { AuditService } from '../audit/audit.service.js';
import { Access, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { HallDto, HallRequestDto } from './halls.dto.js';
import { HallsService } from './halls.service.js';

@Role('organizer')
@Access('assistant')
@Controller('halls')
export class HallsController {
  constructor(private readonly halls: HallsService) {}

  @Get()
  async list() {
    const halls = await this.halls.list();
    return halls.map((hall) => ({ ...hall, photo: undefined }));
  }

  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post('requests')
  request(@User() user: CurrentUser, @Body() dto: HallRequestDto) {
    return this.halls.request(user.organizationId!, dto);
  }
}

@Role('super_admin')
@Controller('admin/halls')
export class HallsAdminController {
  constructor(
    private readonly halls: HallsService,
    private readonly audit: AuditService,
  ) {}

  private note(user: CurrentUser, action: string, name?: string) {
    return this.audit.write(user, {
      topic: 'salle',
      action,
      changes: name ? [{ what: 'Salle', before: null, after: name }] : [],
    });
  }

  @Get()
  overview() {
    return this.halls.overview();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.halls.get(id);
  }

  @Post()
  async create(@User() user: CurrentUser, @Body() dto: HallDto) {
    const hall = await this.halls.create(dto);
    await this.note(user, 'Salle créée', dto.name);
    return hall;
  }

  @HttpCode(200)
  @Post('requests/:id/done')
  closeRequest(@Param('id', ParseUUIDPipe) id: string) {
    return this.halls.closeRequest(id);
  }

  @HttpCode(200)
  @Post(':id/hide')
  async hide(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { name } = await this.halls.get(id);
    const done = await this.halls.hide(id, true);
    await this.note(user, 'Salle masquée', name);
    return done;
  }

  @HttpCode(200)
  @Post(':id/show')
  async show(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { name } = await this.halls.get(id);
    const done = await this.halls.hide(id, false);
    await this.note(user, 'Salle remise', name);
    return done;
  }

  @Get(':id/photo')
  async photo(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { file, root } = await this.halls.photo(id);
    const headers = { 'Cache-Control': 'private, max-age=86400' };
    res.sendFile(file, { root, headers }, (error) => {
      if (error && !res.headersSent) res.status(404).end();
    });
  }

  @HttpCode(200)
  @Post(':id/photo')
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  setPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.halls.setPhoto(id, file?.buffer);
  }

  @Delete(':id/photo')
  removePhoto(@Param('id', ParseUUIDPipe) id: string) {
    return this.halls.setPhoto(id, null);
  }

  @Put(':id')
  async update(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HallDto,
  ) {
    const done = await this.halls.update(id, dto);
    await this.note(user, 'Salle modifiée', dto.name);
    return done;
  }

  @Delete(':id')
  async remove(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { name } = await this.halls.get(id);
    const done = await this.halls.remove(id);
    await this.note(user, 'Salle supprimée', name);
    return done;
  }
}
