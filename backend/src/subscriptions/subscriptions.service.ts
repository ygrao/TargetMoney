import { billingAccess } from './stripe-billing.service'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { readPricing, publicPricing } from './pricing'
import { planCatalog, subscriptionView, workspaceLimits, financeLimits } from './plans'

@Injectable()
export class SubscriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async getForUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, accountStatus: true, platformRole: true, subscription: true },
    })
    if (!user) throw new UnauthorizedException()
    const current = subscriptionView(user.subscription)
    const pricing = publicPricing(await readPricing(this.prisma))
    const billing = billingAccess(user)
    return {
      current: { ...current, workspaceLimits: workspaceLimits(current.tier), financeLimits: financeLimits(current.tier) },
      plans: planCatalog,
      pricing,
      billingAvailable: billing.checkoutAvailable,
      billing,
      restrictionsActive: true,
      workspaceRestrictionsActive: true,
    }
  }
}
