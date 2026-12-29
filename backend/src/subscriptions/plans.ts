import { testBillingAllowed } from './test-billing-config'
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
    description: 'For individuals, families and small businesses.',
    price: null,
    features: ['Everything in Free', 'Unlimited personal workspaces', 'One business workspace', 'Family and business team sharing with member permissions', 'Unlimited financial accounts', 'Quarterly, yearly and longer custom reports', 'CSV and Excel report exports'],
  },
] as const

// PRO is a legacy database value only. Read it as Premium so existing grants,
// expiry dates, historical audit entries and financial records remain intact.
export type PlanTier = 'FREE' | 'PREMIUM'
export function recordedPlan(tier: SubscriptionTier | null | undefined): PlanTier {
  return tier === 'PREMIUM' || tier === 'PRO' ? 'PREMIUM' : 'FREE'
}

export type SubscriptionRecord = {
  tier: SubscriptionTier
  status: SubscriptionStatus
  currentPeriodEnd: Date | null
  cancelAtPeriodEnd: boolean
  grantType?: SubscriptionGrantType | null
  testMode?: boolean
  userId?: string
}

export function effectiveTier(subscription: SubscriptionRecord | null | undefined, now = new Date()): PlanTier {
  if (!subscription || subscription.tier === 'FREE') return 'FREE'
  if (subscription.testMode && !testBillingAllowed(subscription.userId)) return 'FREE'
  if (subscription.status !== 'ACTIVE' && subscription.status !== 'TRIALING') return 'FREE'
  // A paid record without a verified, unexpired period must fail closed.
  if (!subscription.currentPeriodEnd || subscription.currentPeriodEnd <= now) return 'FREE'
  return recordedPlan(subscription.tier)
}

export function planEntitlements(tier: PlanTier) {
  return {
    personalMoneyManagement: true,
    workspaceSharing: tier === 'PREMIUM',
    businessWorkspaces: tier === 'PREMIUM',
    teamAccess: tier === 'PREMIUM',
  }
}

export function subscriptionView(subscription: SubscriptionRecord | null | undefined, now = new Date()) {
  const tier = effectiveTier(subscription, now)
  return {
    tier,
    status: tier === 'FREE' ? 'FREE' : subscription!.status,
    paidRecord: subscription && subscription.tier !== 'FREE' ? {
      tier: recordedPlan(subscription.tier),
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      grantType: subscription.grantType ?? null,
      testMode: subscription.testMode === true,
    } : null,
    entitlements: planEntitlements(tier),
  }
}

// null represents unlimited owned workspaces. Invitations do not count against
// an invitee's quota, and a downgrade never deletes or hides the owner's data.
export function workspaceLimits(tier: PlanTier): { personal: number | null; business: number } {
  return tier === 'PREMIUM' ? { personal: null, business: 1 } : { personal: 1, business: 0 }
}

// Financial limits follow the workspace OWNER, not an invited member's plan.
// null represents unlimited. Active account counts span all owned workspaces;
// archived accounts keep their ledger but do not take an active slot.
export function financeLimits(tier: PlanTier) {
  return tier === 'FREE'
    ? { activeAccounts: 3, reportDays: 31, exportReports: false }
    : { activeAccounts: null, reportDays: null, exportReports: true }
}
export function ownedActiveAccounts(ownerId: string): Prisma.AccountWhereInput {
  return { isArchived: false, workspace: { members: { some: { userId: ownerId, role: 'OWNER' } } } }
}
