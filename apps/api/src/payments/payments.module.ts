import { Module } from '@nestjs/common';
import { CoversService } from '../events/covers.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { RetrievalService } from '../orders/retrieval.service.js';
import { TicketMailService } from '../orders/ticket-mail.service.js';
import { FineoPayProvider } from './fineopay.provider.js';
import {
  OrdersController,
  PaymentsAdminController,
} from './payments.controllers.js';
import { PaymentsService } from './payments.service.js';
import { PROVIDERS, type PaymentProvider } from './provider.js';
import { SimulatorProvider } from './simulator.provider.js';

/** Par ordre de préférence. Un nouveau prestataire s'ajoute ici, et nulle part ailleurs. */
const ALL = [FineoPayProvider, SimulatorProvider];

@Module({
  controllers: [OrdersController, PaymentsAdminController],
  providers: [
    ...ALL,
    CoversService,
    {
      provide: PROVIDERS,
      inject: ALL,
      useFactory: (...list: PaymentProvider[]) => list,
    },
    OrdersService,
    PaymentsService,
    TicketMailService,
    RetrievalService,
  ],
  exports: [OrdersService, RetrievalService, TicketMailService],
})
export class PaymentsModule {}
