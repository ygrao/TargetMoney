import { testBillingUserIds } from '../subscriptions/test-billing-config'
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { AccountStatus, Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { effectivePlatformRole, isDemoAccount, platformPermissions } from './platform-roles'
import { effectiveTier, recordedPlan, PlanTier, SubscriptionRecord } from '../subscriptions/plans'
import { pricingChange, pricingId, readPricing } from '../subscriptions/pricing'

const roleSelect = { id: true, email: true, platformRole: true, accountStatus: true } as const
const subscriptionSelect = {
  tier: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, grantType: true,
  providerCustomerId: true, providerSubscriptionId: true, testMode: true, userId: true,
} as const
const directorySelect = { ...roleSelect, createdAt: true, lastLoginAt: true, subscription: { select: subscriptionSelect }, stripeTestCheckout: { select: { attemptId: true } } } as const
const PAGE_SIZE = 25
const nonDemo: Prisma.UserWhereInput = { NOT: { email: { equals: 'demo@targetmoney.test', mode: 'insensitive' } } }

function pageOf(value: unknown) {
  const page = value === undefined ? 1 : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new BadRequestException('Invalid page')
  return page
}

function choice<T extends string>(input: unknown, values: readonly T[], label: string): T | undefined {
  if (input === undefined || input === '') return undefined
  if (typeof input !== 'string' || !values.includes(input as T)) throw new BadRequestException('Invalid ' + label)
  return input as T
}

export function planFilter(tier: PlanTier, now: Date): Prisma.UserWhereInput {
  const paid: Prisma.UserWhereInput = {
    subscription: { is: { tier: { in: ['PREMIUM', 'PRO'] }, status: { in: ['ACTIVE', 'TRIALING'] }, currentPeriodEnd: { gt: now }, OR: [{ testMode: false }, { testMode: true, userId: { in: testBillingUserIds() } }] } },
  }
  // The complement includes accounts with no subscription and expired, canceled,
  // unpaid or otherwise invalid paid records, exactly as effectiveTier returns Free.
  return tier === 'FREE'
    ? { OR: [{ subscription: { is: null } }, { subscription: { is: { OR: [
      { tier: 'FREE' }, { status: { notIn: ['ACTIVE', 'TRIALING'] } }, { currentPeriodEnd: null }, { currentPeriodEnd: { lte: now } }, { testMode: true, userId: { notIn: testBillingUserIds() } },
    ] } } }] }
    : paid
}

function roleFilter(role: string): Prisma.UserWhereInput {
  const ownerId = process.env.SITE_OWNER_USER_ID?.trim()
  const owner: Prisma.UserWhereInput = ownerId ? { AND: [nonDemo, { id: ownerId }] } : { id: { in: [] } }
  const admin: Prisma.UserWhereInput = { AND: [nonDemo, { platformRole: 'ADMIN' }, { NOT: owner }] }
  if (role === 'SITE_OWNER') return owner
  if (role === 'ADMIN') return admin
  return { NOT: { OR: [owner, admin] } }
}

type Grant = SubscriptionRecord & { providerCustomerId?: string | null; providerSubscriptionId?: string | null }
function grantMetadata(record: Grant | null | undefined, now: Date) {
  return {
    plan: effectiveTier(record, now), recordedTier: recordedPlan(record?.tier),
    status: record?.status ?? null,
    expiresAt: record?.currentPeriodEnd?.toISOString() ?? null,
    grantType: record?.grantType ?? null,
    providerManaged: Boolean(record?.providerCustomerId || record?.providerSubscriptionId),
    testMode: record?.testMode === true,
  }
}

export function subscriptionChange(body: { tier?: unknown; grantType?: unknown; expiresAt?: unknown } | undefined, now = new Date()) {
  const tier = choice(body?.tier, ['FREE','PREMIUM'] as const, 'subscription plan')
  if (!tier) throw new BadRequestException('Choose a subscription plan')
  if (tier === 'FREE') return { tier, status: 'CANCELED' as const, currentPeriodEnd: null, cancelAtPeriodEnd: false, grantType: null }
  const grantType = choice(body?.grantType, ['MANUAL','COMPLIMENTARY'] as const, 'grant type')
  if (!grantType) throw new BadRequestException('Choose manual or complimentary access')
  if (typeof body?.expiresAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(body.expiresAt)) throw new BadRequestException('Choose an expiry date')
  const end = new Date(body.expiresAt)
  if (!Number.isFinite(end.getTime()) || end.toISOString() !== body.expiresAt || end <= now) throw new BadRequestException('Expiry must be in the future')
  return { tier, status: 'ACTIVE' as const, currentPeriodEnd: end, cancelAtPeriodEnd: true, grantType }
}

function accountId(id: string) {
  if (typeof id !== 'string' || !id || id.length > 128) throw new BadRequestException('Invalid account')
}

@Injectable()
export class PlatformService {
  constructor(private readonly prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: roleSelect })
    if (!user || user.accountStatus !== 'ACTIVE') throw new UnauthorizedException()
    const role = effectivePlatformRole(user)
    return { accountId: user.id, role, permissions: platformPermissions(role) }
  }

  async directory(actorId: string, query: Record<string, unknown> | string = {}) {
    const actor = await this.me(actorId)
    if (!actor.permissions.viewUserDirectory) throw new ForbiddenException('Site administration access is required')
    if (typeof query === 'string') query = { page: query }
    const page = pageOf(query.page)
    const now = new Date()
    const role = choice(query.role, ['USER','ADMIN','SITE_OWNER'] as const, 'role')
    const status = choice(query.status, ['ACTIVE','SUSPENDED'] as const, 'account status')
    const tier = choice(query.plan, ['FREE','PREMIUM'] as const, 'plan')
    const search = query.search === undefined ? '' : query.search
    if (typeof search !== 'string' || search.length > 254) throw new BadRequestException('Invalid search')
    const filters: Prisma.UserWhereInput[] = []
    if (search.trim()) filters.push({ email: { contains: search.trim(), mode: 'insensitive' } })
    if (role) filters.push(roleFilter(role))
    if (status) filters.push({ accountStatus: status })
    if (tier) filters.push(planFilter(tier, now))
    const where: Prisma.UserWhereInput = { AND: filters }
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, select: directorySelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE + 1 }),
      this.prisma.user.count({ where: { AND: [nonDemo, where] } }),
    ])
    return { page, total, hasNext: rows.length > PAGE_SIZE, users: rows.slice(0, PAGE_SIZE).map(user => ({
      id: user.id, email: user.email, createdAt: user.createdAt.toISOString(), lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      role: effectivePlatformRole(user), accountStatus: user.accountStatus, demo: isDemoAccount(user.email),
      ...grantMetadata(user.subscription, now),
      ...(user.stripeTestCheckout ? { providerManaged: true, testMode: true } : {}),
    })) }
  }

  async stats(actorId: string) {
    if (!(await this.me(actorId)).permissions.viewUserDirectory) throw new ForbiddenException('Site administration access is required')
    const now = new Date()
    const count = (where: Prisma.UserWhereInput) => this.prisma.user.count({ where: { AND: [nonDemo, where] } })
    const [total, active, suspended, free, premium, recent] = await Promise.all([
      count({}), count({ accountStatus: 'ACTIVE' }), count({ accountStatus: 'SUSPENDED' }),
      count(planFilter('FREE', now)), count(planFilter('PREMIUM', now)),
      count({ createdAt: { gte: new Date(now.getTime() - 30 * 86400000) } }),
    ])
    return { total, active, suspended, free, premium, newLast30Days: recent }
  }

  async changeRole(actorId: string, targetId: string, role: unknown) {
    const actor = await this.me(actorId)
    if (!actor.permissions.manageAdministratorRoles) throw new ForbiddenException('Only the Site Owner can assign administrator roles')
    if (role !== 'USER' && role !== 'ADMIN') throw new BadRequestException('Choose Regular User or Administrator')
    accountId(targetId)
    return this.prisma.$transaction(async tx => {
      const target = await tx.user.findUnique({ where: { id: targetId }, select: roleSelect })
      if (!target) throw new NotFoundException('Account not found')
      if (effectivePlatformRole(target) === 'SITE_OWNER' || target.id === actorId || isDemoAccount(target.email)) throw new ForbiddenException('This account role cannot be changed here')
      const previousRole = target.platformRole
      if (previousRole === role) return { id: target.id, role }
      const updated = await tx.user.updateMany({ where: { id: target.id, platformRole: previousRole }, data: { platformRole: role } })
      if (updated.count !== 1) throw new ConflictException('The role changed. Refresh and try again.')
      await tx.platformRoleChange.create({ data: { actorId, targetId: target.id, previousRole, newRole: role } })
      return { id: target.id, role }
    })
  }

  async changeStatus(actorId: string, targetId: string, status: unknown) {
    if (!(await this.me(actorId)).permissions.manageAccounts) throw new ForbiddenException('Only the Site Owner can change account status')
    if (status !== 'ACTIVE' && status !== 'SUSPENDED') throw new BadRequestException('Choose Active or Suspended')
    accountId(targetId)
    return this.prisma.$transaction(async tx => {
      const target = await tx.user.findUnique({ where: { id: targetId }, select: roleSelect })
      if (!target) throw new NotFoundException('Account not found')
      if (target.id === actorId || effectivePlatformRole(target) === 'SITE_OWNER') throw new ForbiddenException('This account status cannot be changed here')
      if (target.accountStatus === status) return { id: targetId, accountStatus: status }
      const changed = await tx.user.updateMany({
        where: { id: targetId, accountStatus: target.accountStatus },
        data: { accountStatus: status as AccountStatus, sessionVersion: { increment: 1 } },
      })
      if (changed.count !== 1) throw new ConflictException('Account status changed. Refresh and try again.')
      await tx.platformAuditEvent.create({ data: { actorId, targetId, action: 'ACCOUNT_STATUS_CHANGED', before: { accountStatus: target.accountStatus }, after: { accountStatus: status } } })
      return { id: targetId, accountStatus: status }
    })
  }

  async changeSubscription(actorId: string, targetId: string, body: { tier?: unknown; grantType?: unknown; expiresAt?: unknown }) {
    if (!(await this.me(actorId)).permissions.manageSubscriptions) throw new ForbiddenException('Only the Site Owner can change subscriptions')
    accountId(targetId)
    const now = new Date()
    const data = subscriptionChange(body, now)
    try {
      return await this.prisma.$transaction(async tx => {
        const target = await tx.user.findUnique({ where: { id: targetId }, select: { ...roleSelect, subscription: { select: subscriptionSelect }, stripeTestCheckout: { select: { attemptId: true } } } })
        if (!target) throw new NotFoundException('Account not found')
        const before = grantMetadata(target.subscription, now)
        if (before.providerManaged || target.stripeTestCheckout) throw new ConflictException('This subscription is managed by a billing provider and cannot be changed manually')
        if (!target.subscription && data.tier === 'FREE') return { id: targetId, ...before }
        const record = await tx.subscription.upsert({ where: { userId: targetId }, create: { userId: targetId, ...data }, update: data, select: subscriptionSelect })
        const after = grantMetadata(record, now)
        if (JSON.stringify(before) !== JSON.stringify(after)) await tx.platformAuditEvent.create({ data: { actorId, targetId, action: 'SUBSCRIPTION_CHANGED', before, after } })
        return { id: targetId, ...after }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002','P2034'].includes(error.code)) throw new ConflictException('Subscription changed. Refresh and try again.')
      throw error
    }
  }

  async pricing(actorId: string) {
    if ((await this.me(actorId)).role !== 'SITE_OWNER') throw new ForbiddenException('Only the Site Owner can manage pricing')
    return readPricing(this.prisma)
  }

  async changePricing(actorId: string, body: unknown) {
    if ((await this.me(actorId)).role !== 'SITE_OWNER') throw new ForbiddenException('Only the Site Owner can manage pricing')
    const { version, introEndsAt, ...settings } = pricingChange(body)
    try {
      return await this.prisma.$transaction(async tx => {
        const before = await readPricing(tx)
        if (before.version !== version) throw new ConflictException('Pricing changed. Refresh and try again.')
        const data = { ...settings, introEndsAt: introEndsAt ? new Date(introEndsAt) : null }
        if (version === 0) {
          await tx.subscriptionPricing.create({ data: { id: pricingId, ...data, version: 1 } })
        } else {
          const changed = await tx.subscriptionPricing.updateMany({ where: { id: pricingId, version }, data: { ...data, version: { increment: 1 } } })
          if (changed.count !== 1) throw new ConflictException('Pricing changed. Refresh and try again.')
        }
        const after = await readPricing(tx)
        // A pricing change never modifies existing subscription records or charges users.
        await tx.platformAuditEvent.create({ data: { actorId, targetId: 'subscription-pricing', action: 'PRICING_CHANGED', before, after } })
        return after
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002','P2034'].includes(error.code)) throw new ConflictException('Pricing changed. Refresh and try again.')
      throw error
    }
  }

  async audit(actorId: string, query: Record<string, unknown> = {}) {
    if (!(await this.me(actorId)).permissions.viewAuditLog) throw new ForbiddenException('Only the Site Owner can view audit logs')
    const page = pageOf(query.page)
    const kind = choice(query.kind, ['accounts','roles'] as const, 'audit type') ?? 'accounts'
    const paging = { skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE + 1, orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }] }
    const rows = kind === 'roles'
      ? (await this.prisma.platformRoleChange.findMany(paging)).map(r => ({ id: r.id, actorId: r.actorId, targetId: r.targetId, createdAt: r.createdAt, action: 'ROLE_CHANGED', before: { role: r.previousRole }, after: { role: r.newRole } }))
      : await this.prisma.platformAuditEvent.findMany(paging)
    const visible = rows.slice(0, PAGE_SIZE)
    const ids = [...new Set(visible.flatMap(r => [r.actorId, r.targetId]))]
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } })).map(u => [u.id, u.email]))
    return { page, kind, hasNext: rows.length > PAGE_SIZE, events: visible.map(r => ({
      id: r.id, action: r.action, actor: names.get(r.actorId) ?? r.actorId, target: r.action === 'PRICING_CHANGED' ? 'Premium pricing' : names.get(r.targetId) ?? r.targetId,
      createdAt: r.createdAt.toISOString(), before: r.before, after: r.after,
    })) }
  }
}
