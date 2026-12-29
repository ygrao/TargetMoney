import { Injectable, UnauthorizedException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { planCatalog, subscriptionView } from './plans'

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async getForUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { subscription: { select: { tier: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, grantType: true } } },
    })
    if (!user) throw new UnauthorizedException()
    return {
      current: subscriptionView(user.subscription),
      plans: planCatalog,
      // Billing and restrictions must be enabled only after payment and plan-limit
      // decisions. Existing finance functionality is still available for QA.
      billingAvailable: false,
      restrictionsActive: false,
    }
  }
}
