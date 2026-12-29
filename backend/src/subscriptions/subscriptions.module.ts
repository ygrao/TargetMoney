import { StripeBillingController } from './stripe-billing.controller'
import { StripeBillingService } from './stripe-billing.service'
import { Module } from '@nestjs/common'
import { SubscriptionsService } from './subscriptions.service'
import { SubscriptionsController } from './subscriptions.controller'

@Module({ controllers: [SubscriptionsController, StripeBillingController], providers: [SubscriptionsService, StripeBillingService], exports: [SubscriptionsService] })
export class SubscriptionsModule {}
