import { SubscriptionGrantType, SubscriptionStatus, SubscriptionTier } from '@prisma/client'

export const planCatalog = [
  {
    tier: 'FREE',
    name: 'Free',
    description: 'For managing your own money.',
    price: { amountMinor: 0, currency: null, interval: null },
    features: [
      'Personal accounts, income and expenses',
      'Recurring expenses, loans and repayments',
      'Work records, budgets and earnings targets',
      'Multi-currency balances, forecasts and reports',
    ],
  },
  {
    tier: 'PREMIUM',
    name: 'Premium',
    description: 'For individuals who want to share financial workspaces.',
    price: null,
    features: ['Everything in Free', 'Personal workspace sharing'],
  },
  {
    tier: 'PRO',
    name: 'Pro',
    description: 'For small businesses and teams.',
    price: null,
    features: ['Everything in Premium', 'Business workspaces', 'Team access and workspace permissions'],
  },
] as const

export type SubscriptionRecord = {
  tier: SubscriptionTier
  status: SubscriptionStatus
  currentPeriodEnd: Date | null
  cancelAtPeriodEnd: boolean
  grantType?: SubscriptionGrantType | null
}

export function effectiveTier(subscription: SubscriptionRecord | null | undefined, now = new Date()): SubscriptionTier {
  if (!subscription || subscription.tier === 'FREE') return 'FREE'
  if (subscription.status !== 'ACTIVE' && subscription.status !== 'TRIALING') return 'FREE'
  // A paid record without a verified, unexpired period must fail closed.
  if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd <= now) return 'FREE'
  return subscription.tier
}

export function planEntitlements(tier: SubscriptionTier) {
  return {
    personalMoneyManagement: true,
    workspaceSharing: tier === 'PREMIUM' || tier === 'PRO',
    businessWorkspaces: tier === 'PRO',
    teamAccess: tier === 'PRO',
  }
}

export function subscriptionView(subscription: SubscriptionRecord | null | undefined, now = new Date()) {
  const tier = effectiveTier(subscription, now)
  return {
    tier,
    status: tier === 'FREE' ? 'FREE' : subscription!.status,
    paidRecord: subscription && subscription.tier !== 'FREE' ? {
      tier: subscription.tier,
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      grantType: subscription.grantType ?? null,
    } : null,
    entitlements: planEntitlements(tier),
  }
}
