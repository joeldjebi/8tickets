import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Access, Role, User } from '../auth/auth.guard.js';
import type { CurrentUser } from '../auth/auth.service.js';
import { EventsService } from '../events/events.service.js';
import { sendFile } from '../common/sheet.js';
import { DashboardService } from './dashboard.service.js';
import { ExportQuery, ReportQuery } from './reports.dto.js';
import { ReportsService, type Viewer } from './reports.service.js';

const boss = (user: CurrentUser): Viewer => ({
  org: user.organizationId,
  boss: true,
});

/** Chiffres, tableaux et fichiers de toute la plateforme. */
@Role('super_admin')
@Access('accountant')
@Controller('admin/reports')
export class AdminReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('stats')
  stats(@Query() f: ReportQuery) {
    return this.reports.stats(f);
  }

  @Get('sales')
  sales(@Query() f: ReportQuery) {
    return this.reports.sales(f);
  }

  @Get('buyers')
  buyers(@Query() f: ReportQuery) {
    return this.reports.buyers(f);
  }

  /** Qui vient, billet par billet. */
  @Get('attendees')
  attendees(@Query() f: ReportQuery) {
    return this.reports.attendees(f);
  }

  /** Installations de l'app, jour par jour. */
  @Get('installs')
  installs(@Query() f: ReportQuery) {
    return this.reports.installs(f);
  }

  /** Un administrateur valide les événements : il voit leur liste, pas le reste. */
  @Role('admin')
  @Access('assistant', 'accountant')
  @Get('events')
  events(@User() user: CurrentUser, @Query() f: ReportQuery) {
    return this.reports.events(f, boss(user));
  }

  @Get('organizers')
  organizers(@Query() f: ReportQuery) {
    return this.reports.organizers(f);
  }

  @Get('organizers/:id')
  organizer(@Param('id', ParseUUIDPipe) id: string) {
    return this.reports.organizer(id);
  }

  @Role('admin')
  @Access('assistant', 'accountant')
  @Get('options')
  options(@User() user: CurrentUser) {
    return this.reports.options(boss(user));
  }

  @Get('export/:kind')
  async export(
    @User() user: CurrentUser,
    @Param('kind') kind: string,
    @Query() { format, ...f }: ExportQuery,
    @Res() res: Response,
  ) {
    sendFile(res, await this.reports.file(kind, f, boss(user), format));
  }
}

/** Les mêmes, limités à la structure de l'utilisateur : `org` n'est jamais lu dans l'adresse. */
@Role('organizer')
@Access('accountant')
@Controller('organizer/reports')
export class OrganizerReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly dashboard: DashboardService,
    private readonly events: EventsService,
  ) {}

  private viewer(user: CurrentUser): Viewer {
    return { org: user.organizationId, boss: false };
  }

  @Get('stats')
  stats(@User() user: CurrentUser, @Query() f: ReportQuery) {
    return this.reports.stats({ ...f, org: user.organizationId! });
  }

  @Get('sales')
  sales(@User() user: CurrentUser, @Query() f: ReportQuery) {
    return this.reports.sales({
      ...f,
      org: user.organizationId!,
      hide: true,
    });
  }

  @Get('buyers')
  buyers(@User() user: CurrentUser, @Query() f: ReportQuery) {
    return this.reports.buyers({
      ...f,
      org: user.organizationId!,
      hide: true,
    });
  }

  @Access('assistant', 'accountant')
  @Get('events')
  list(@User() user: CurrentUser, @Query() f: ReportQuery) {
    return this.reports.events(
      { ...f, org: user.organizationId! },
      this.viewer(user),
    );
  }

  @Get('events/:id')
  async summary(
    @User() user: CurrentUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.events.getMine(user.organizationId!, id);
    return this.dashboard.eventSummary(id);
  }

  @Access('assistant', 'accountant')
  @Get('options')
  options(@User() user: CurrentUser) {
    return this.reports.options(this.viewer(user));
  }

  @Get('export/:kind')
  async export(
    @User() user: CurrentUser,
    @Param('kind') kind: string,
    @Query() { format, ...f }: ExportQuery,
    @Res() res: Response,
  ) {
    sendFile(
      res,
      await this.reports.file(
        kind,
        { ...f, org: user.organizationId!, hide: true },
        this.viewer(user),
        format,
      ),
    );
  }
}
