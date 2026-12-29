import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { Prisma } from '@prisma/client'
import { effectiveTier, workspaceLimits, ownedActiveAccounts } from '../subscriptions/plans'
import { requireWorkspaceAccess, workspaceAccessFor, workspaceMemberSelect, workspaceUserSelect } from './workspace-access'

type CreateWorkspaceInput = {
  name: string
  type?: 'PERSONAL' | 'BUSINESS'
  baseCurrency?: string
  userId: string
}

@Injectable()
export class WorkspacesService {
  constructor(private readonly prisma: PrismaService) {}

  async listForUser(userId: string) {
    const rows = await this.prisma.workspace.findMany({
      where: { members: { some: { userId } } },
      include: { members: { where: { OR: [{ userId }, { role: 'OWNER' }] }, select: workspaceMemberSelect } },
      orderBy: { createdAt: 'asc' },
    })
    return rows.flatMap(({ members, ...workspace }) => {
      const access = workspaceAccessFor({ ...workspace, members }, userId)
      return access ? [{ ...workspace, members: [{ role: access.role }], access }] : []
    })
  }

  async create(input: CreateWorkspaceInput) {
    const type = input.type ?? 'PERSONAL'
    if (type !== 'PERSONAL' && type !== 'BUSINESS') throw new BadRequestException('Choose a personal or business workspace')
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name || name.length > 120) throw new BadRequestException('Enter a workspace name up to 120 characters')
    try {
      return await this.prisma.$transaction(async tx => {
        const user = await tx.user.findUnique({ where: { id: input.userId }, select: workspaceUserSelect })
        if (!user || user.accountStatus !== 'ACTIVE') throw new ForbiddenException('Sign in again to create a workspace')
        const limits = workspaceLimits(effectiveTier(user.subscription))
        const limit = type === 'PERSONAL' ? limits.personal : limits.business
        if (limit !== null) {
          const count = await tx.workspace.count({ where: { type, members: { some: { userId: user.id, role: 'OWNER' } } } })
          if (count >= limit) throw new ForbiddenException(type === 'BUSINESS' && limit === 0 ? 'A Premium subscription is required to create a business workspace' : 'You have reached your plan’s workspace limit')
        }
        return tx.workspace.create({
          data: {
            name, type,
            defaultCurrency: (input.baseCurrency ?? 'AUD').toUpperCase(),
            reportingCurrency: (input.baseCurrency ?? 'AUD').toUpperCase(),
            members: { create: { userId: user.id, role: 'OWNER' } },
          },
          include: { members: { select: { role: true } } },
        })
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Workspace changed. Try again.')
      throw error
    }
  }

  async getForUser(workspaceId: string, userId: string) {
    const access = await requireWorkspaceAccess(this.prisma, workspaceId, userId)
    const workspace = await this.get(workspaceId)
    const activeAccountsUsed = access.finance.activeAccounts !== null && access.role === 'OWNER' ? await this.prisma.account.count({ where: ownedActiveAccounts(userId) }) : null
    return { ...workspace, members: [{ role: access.role }], access, activeAccountsUsed }
  }

  async settings(workspaceId: string,userId: string,input:{workingDays?:number[];preferredAccountId?:string|null;displayTimeZone?:string|null;dateFormat?:string|null}) {
    const access = await requireWorkspaceAccess(this.prisma,workspaceId,userId)
    if (!access.canManage) throw new ForbiddenException('Only workspace administrators can change settings')
    if (input.workingDays !== undefined && (!Array.isArray(input.workingDays)||!input.workingDays.length||input.workingDays.some(d=>!Number.isInteger(d)||d<0||d>6))) throw new BadRequestException('Choose at least one valid working day')
    if (input.preferredAccountId && !await this.prisma.account.findFirst({where:{id:input.preferredAccountId,workspaceId,isArchived:false}})) throw new BadRequestException('Choose an active account')
    if(input.displayTimeZone) try {new Intl.DateTimeFormat('en-AU',{timeZone:input.displayTimeZone}).format()} catch {throw new BadRequestException('Choose a valid time zone')}
    if(input.dateFormat && !['en-AU','en-US','ISO'].includes(input.dateFormat))throw new BadRequestException('Choose a valid date format')
    return this.prisma.workspace.update({where:{id:workspaceId},data:{workingDays:input.workingDays===undefined?undefined:[...new Set(input.workingDays)],preferredAccountId:input.preferredAccountId,displayTimeZone:input.displayTimeZone,dateFormat:input.dateFormat}})
  }

  async get(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
    })
    if (!workspace) throw new NotFoundException('Workspace not found')
    return workspace
  }
}
