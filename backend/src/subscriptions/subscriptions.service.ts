import { Injectable, UnauthorizedException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { planCatalog, subscriptionView, workspaceLimits } from './plans'

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async getForUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { subscription: { select: { tier: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, grantType: true } } },
    })
    if (!user) throw new UnauthorizedException()
    const current = subscriptionView(user.subscription)
    return {
      current: { ...current, workspaceLimits: workspaceLimits(current.tier) },
      plans: planCatalog,
      // Workspace creation and sharing are enforced. Other plan limits and billing are pending.
      billingAvailable: false,
      restrictionsActive: false,
      workspaceRestrictionsActive: true,
    }
  }
}
