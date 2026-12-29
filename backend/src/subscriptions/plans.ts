import { Prisma, SubscriptionGrantType, SubscriptionStatus, SubscriptionTier } from '@prisma/client'

export const planCatalog = [
  {
    tier: 'FREE',
    name: 'Free',
    description: 'For managing your own money.',
    price: { amountMinor: 0, currency: null, interval: null },
    features: [
      'One personal workspace',
      'Up to three active financial accounts',
      'Income, expenses and account history',
      'Recurring expenses, loans and repayments',
      'Work records, budgets and earnings targets',
      'Multi-currency balances and forecasts',
      'Reports for periods up to 31 days',
    ],
  },
  {
    tier: 'PREMIUM',
    name: 'Premium',
    description: 'For individuals who want to share financial workspaces.',
    price: null,
    features: ['Everything in Free', 'Up to three personal workspaces', 'Family sharing with member permissions', 'Unlimited financial accounts', 'Quarterly, yearly and longer custom reports', 'CSV and Excel report exports'],
  },
  {
    tier: 'PRO',
    name: 'Pro',
    description: 'For small businesses and teams.',
    price: null,
    features: ['Everything in Premium', 'Unlimited personal workspaces', 'One business workspace', 'Team access and workspace permissions'],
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

// null represents unlimited owned workspaces. Invitations do not count against
// an invitee's quota, and a downgrade never deletes or hides the owner's data.
export function workspaceLimits(tier: SubscriptionTier): { personal: number | null; business: number } {
  return tier === 'PRO' ? { personal: null, business: 1 } : tier === 'PREMIUM' ? { personal: 3, business: 0 } : { personal: 1, business: 0 }
}

// Financial limits follow the workspace OWNER, not an invited member's plan.
// null represents unlimited. Active account counts span all owned workspaces;
// archived accounts keep their ledger but do not take an active slot.
export function financeLimits(tier: SubscriptionTier) {
  return tier === 'FREE'
    ? { activeAccounts: 3, reportDays: 31, exportReports: false }
    : { activeAccounts: null, reportDays: null, exportReports: true }
}
export function ownedActiveAccounts(ownerId: string): Prisma.AccountWhereInput {
  return { isArchived: false, workspace: { members: { some: { userId: ownerId, role: 'OWNER' } } } }
}
