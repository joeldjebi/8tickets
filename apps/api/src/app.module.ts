import { InstallsController } from './installs/installs.controller.js';
import {
  ReleasesController,
  UpdateController,
} from './installs/releases.controllers.js';
import { ReleasesService } from './installs/releases.service.js';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { MailModule } from '@nestjs/mail';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import { DashboardController } from './admin/dashboard.controller.js';
import { DashboardService } from './admin/dashboard.service.js';
import {
  AdminReportsController,
  OrganizerReportsController,
} from './admin/reports.controllers.js';
import { ReportsService } from './admin/reports.service.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthController } from './auth/auth.controller.js';
import { SessionGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { MoneyInterceptor } from './auth/money.interceptor.js';
import { DbModule } from './db/db.module.js';
import { CoversService } from './events/covers.service.js';
import {
  AdminController,
  OrganizerController,
  PublicController,
} from './events/events.controllers.js';
import { DraftController } from './events/draft.controller.js';
import { EventsService } from './events/events.service.js';
import { GateController, GatesController } from './gate/gate.controllers.js';
import { GateService } from './gate/gate.service.js';
import {
  HallsAdminController,
  HallsController,
} from './halls/halls.controllers.js';
import { HallsService } from './halls/halls.service.js';
import { AppleWallet } from './tickets/apple.wallet.js';
import { GoogleWallet } from './tickets/google.wallet.js';
import { TicketsController } from './tickets/tickets.controller.js';
import { TicketsService } from './tickets/tickets.service.js';
import {
  CancelledMail,
  InvitationMail,
  PartnerMail,
  PasswordChangedMail,
  PayoutMail,
  PlanMail,
  ResaleAskMail,
  ResetMail,
} from './mail/mails-gestion.js';
import { mailOptions } from './mail/mail.options.js';
import {
  CodeMail,
  DeskMail,
  DeviceMail,
  FindMail,
  OrganizerMail,
  SecurityMail,
  SentMail,
  TicketsMail,
  TransferMail,
  WaitMail,
  WelcomeMail,
} from './mail/mails.js';
import {
  MessagesController,
  NewsController,
} from './messages/messages.controllers.js';
import { AnnounceController } from './messages/announce.controller.js';
import { AnnounceService } from './messages/announce.service.js';
import { MessagesService } from './messages/messages.service.js';
import { LiveController, AdminLiveController } from './live/live.controller.js';
import { LiveService } from './live/live.service.js';
import {
  AdminReviewsController,
  OrganizerReviewsController,
  ReviewsController,
} from './reviews/reviews.controllers.js';
import { ReviewMail } from './reviews/review.mail.js';
import { ReviewsService } from './reviews/reviews.service.js';
import {
  PassesController,
  ProtectionController,
} from './passes/passes.controller.js';
import { PassesService } from './passes/passes.service.js';
import {
  PartnerLinkController,
  PartnersController,
  PartnerScanController,
} from './partners/partners.controllers.js';
import { PartnersService } from './partners/partners.service.js';
import { PartnerScanService } from './partners/scan.service.js';
import { PaymentsModule } from './payments/payments.module.js';
import { FirebaseSender } from './push/firebase.sender.js';
import {
  PayoutsAdminController,
  PayoutsOrganizerController,
} from './payouts/payouts.controllers.js';
import {
  InstalmentsAdminController,
  InstalmentsController,
} from './instalments/instalments.controllers.js';
import { InstalmentsService } from './instalments/instalments.service.js';
import { PayoutsService } from './payouts/payouts.service.js';
import { PushController } from './push/push.controller.js';
import { PushService } from './push/push.service.js';
import {
  InvitationController,
  TeamController,
} from './team/team.controllers.js';
import { TeamService } from './team/team.service.js';
import { DuplicateService } from './sell/duplicate.service.js';
import { GuestsService } from './sell/guests.service.js';
import { PapersService } from './sell/papers.service.js';
import {
  SellController,
  SellPublicController,
} from './sell/sell.controllers.js';
import { SellService } from './sell/sell.service.js';
import {
  ResalesAdminController,
  ResalesController,
  ResalesPublicController,
} from './resale/resales.controllers.js';
import {
  InsuranceAdminController,
  InsurancePublicController,
  InsurerController,
} from './insurance/insurance.controllers.js';
import { ClaimsService } from './insurance/claims.service.js';
import { InsurersService } from './insurance/insurers.service.js';
import { ProofStore } from './insurance/proof.js';
import { InsuranceMail, InsurerMail } from './mail/mails-assurance.js';
import { ResalesService } from './resale/resales.service.js';
import { WaitlistService } from './sell/waitlist.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot({
      throttlers: [{ limit: 600, ttl: 60_000 }],
      // Le site lui-même prépare les pages de tous les visiteurs : il n'est pas limité.
      // Les appels des navigateurs, eux, arrivent avec un en-tête « forwarded ».
      skipIf: (ctx) => {
        const req = ctx.switchToHttp().getRequest<Request>();
        return (
          process.env.NODE_ENV !== 'test' &&
          !req.headers['x-forwarded-for'] &&
          !req.headers['x-forwarded-host'] &&
          req.method === 'GET' &&
          /^(::1|::ffff:127\.|127\.)/.test(req.socket.remoteAddress ?? '')
        );
      },
      errorMessage: 'Trop d’essais. Patientez un moment avant de recommencer.',
    }),
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: mailOptions,
    }),
    DbModule,
    AuditModule,
    PaymentsModule,
  ],
  controllers: [
    AuthController,
    PublicController,
    OrganizerController,
    DraftController,
    AdminController,
    DashboardController,
    AdminReportsController,
    OrganizerReportsController,
    HallsController,
    HallsAdminController,
    TicketsController,
    GatesController,
    GateController,
    PartnersController,
    PartnerLinkController,
    PartnerScanController,
    PassesController,
    ProtectionController,
    PushController,
    NewsController,
    InstallsController,
    ReleasesController,
    UpdateController,
    AnnounceController,
    MessagesController,
    PayoutsAdminController,
    PayoutsOrganizerController,
    TeamController,
    InvitationController,
    LiveController,
    AdminLiveController,
    ReviewsController,
    OrganizerReviewsController,
    AdminReviewsController,
    SellController,
    SellPublicController,
    InstalmentsAdminController,
    InstalmentsController,
    ResalesPublicController,
    ResalesAdminController,
    ResalesController,
    InsurancePublicController,
    InsuranceAdminController,
    InsurerController,
  ],
  providers: [
    AuthService,
    CodeMail,
    WelcomeMail,
    TicketsMail,
    SecurityMail,
    FindMail,
    DeviceMail,
    DeskMail,
    TransferMail,
    SentMail,
    OrganizerMail,
    ResetMail,
    PasswordChangedMail,
    InvitationMail,
    PayoutMail,
    CancelledMail,
    PayoutsService,
    TeamService,
    AnnounceService,
    MessagesService,
    ReleasesService,
    LiveService,
    ReviewMail,
    ReviewsService,
    PassesService,
    FirebaseSender,
    PushService,
    EventsService,
    CoversService,
    DashboardService,
    ReportsService,
    HallsService,
    TicketsService,
    GateService,
    PartnerMail,
    PartnersService,
    PartnerScanService,
    AppleWallet,
    GoogleWallet,
    WaitMail,
    SellService,
    DuplicateService,
    GuestsService,
    PapersService,
    WaitlistService,
    PlanMail,
    InstalmentsService,
    ResaleAskMail,
    ResalesService,
    InsurerMail,
    InsuranceMail,
    ProofStore,
    InsurersService,
    ClaimsService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_INTERCEPTOR, useClass: MoneyInterceptor },
  ],
})
export class AppModule {}
