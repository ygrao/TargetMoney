import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { effectivePlatformRole, isDemoAccount, platformPermissions } from './platform-roles'
import { effectiveTier } from '../subscriptions/plans'

const roleSelect = { id: true, email: true, platformRole: true } as const

@Injectable()
export class PlatformService {
  constructor(private readonly prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: roleSelect })
    if (!user) throw new UnauthorizedException()
    const role = effectivePlatformRole(user)
    return { accountId: user.id, role, permissions: platformPermissions(role) }
  }

  async directory(actorId: string, pageInput?: string) {
    const actor = await this.me(actorId)
    if (!actor.permissions.viewUserDirectory) throw new ForbiddenException('Site administration access is required')
    const page = pageInput === undefined ? 1 : Number(pageInput)
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new BadRequestException('Invalid page')
    const pageSize = 25
    const rows = await this.prisma.user.findMany({
      select: {
        ...roleSelect, createdAt: true,
        subscription: { select: { tier: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
    })
    return {
      page, hasNext: rows.length > pageSize,
      users: rows.slice(0, pageSize).map(user => ({
        id: user.id, email: user.email, createdAt: user.createdAt.toISOString(),
        role: effectivePlatformRole(user),
        plan: effectiveTier(user.subscription),
        demo: isDemoAccount(user.email),
      })),
    }
  }

  async changeRole(actorId: string, targetId: string, role: unknown) {
    const actor = await this.me(actorId)
    if (!actor.permissions.manageAdministratorRoles) throw new ForbiddenException('Only the Site Owner can assign administrator roles')
    if (role !== 'USER' && role !== 'ADMIN') throw new BadRequestException('Choose Regular User or Administrator')
    if (typeof targetId !== 'string' || !targetId || targetId.length > 128) throw new BadRequestException('Invalid account')
    return this.prisma.$transaction(async tx => {
      const target = await tx.user.findUnique({ where: { id: targetId }, select: roleSelect })
      if (!target) throw new NotFoundException('Account not found')
      if (effectivePlatformRole(target) === 'SITE_OWNER' || target.id === actorId || isDemoAccount(target.email)) {
        throw new ForbiddenException('This account role cannot be changed here')
      }
      const previousRole = target.platformRole
      if (previousRole === role) return { id: target.id, role }
      const updated = await tx.user.updateMany({
        where: { id: target.id, platformRole: previousRole },
        data: { platformRole: role },
      })
      if (updated.count !== 1) throw new ConflictException('The role changed. Refresh and try again.')
      await tx.platformRoleChange.create({ data: { actorId, targetId: target.id, previousRole, newRole: role } })
      return { id: target.id, role }
    })
  }
}
