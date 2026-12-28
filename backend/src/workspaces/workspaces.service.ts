import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

type CreateWorkspaceInput = {
  name: string
  type?: 'PERSONAL' | 'BUSINESS'
  baseCurrency?: string
  userEmail: string
  userName?: string
}

@Injectable()
export class WorkspacesService {
  constructor(private readonly prisma: PrismaService) {}

  async listForUser(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } })
    if (!user) return []
    return this.prisma.workspace.findMany({
      where: { members: { some: { userId: user.id } } },
      include: { members: { where: { userId: user.id }, select: { role: true } } },
      orderBy: { createdAt: 'asc' },
    })
  }

  async create(input: CreateWorkspaceInput) {
    const email = input.userEmail.toLowerCase().trim()
    const user = await this.prisma.user.upsert({
      where: { email },
      update: { name: input.userName?.trim() || undefined },
      create: { email, name: input.userName?.trim() || null },
    })
    return this.prisma.workspace.create({
      data: {
        name: input.name.trim(),
        type: input.type ?? 'PERSONAL',
        defaultCurrency: (input.baseCurrency ?? 'AUD').toUpperCase(),
        reportingCurrency: (input.baseCurrency ?? 'AUD').toUpperCase(),
        members: { create: { userId: user.id, role: 'OWNER' } },
      },
      include: { members: { select: { role: true, user: { select: { id: true, email: true, name: true } } } } },
    })
  }

  async getForUser(workspaceId: string, userId: string) {
    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { userId, workspaceId } },
    })
    if (!membership) throw new ForbiddenException('You do not have access to this workspace')
    return this.get(workspaceId)
  }

  async settings(workspaceId: string,userId: string,input:{workingDays?:number[];preferredAccountId?:string|null;displayTimeZone?:string|null;dateFormat?:string|null}) {
    await this.getForUser(workspaceId,userId)
    if (input.workingDays !== undefined && (!Array.isArray(input.workingDays)||!input.workingDays.length||input.workingDays.some(d=>!Number.isInteger(d)||d<0||d>6))) throw new BadRequestException('Choose at least one valid working day')
    if (input.preferredAccountId && !await this.prisma.account.findFirst({where:{id:input.preferredAccountId,workspaceId,isArchived:false}})) throw new BadRequestException('Choose an active account')
    if(input.displayTimeZone) try {new Intl.DateTimeFormat('en-AU',{timeZone:input.displayTimeZone}).format()} catch {throw new BadRequestException('Choose a valid time zone')}
    if(input.dateFormat && !['en-AU','en-US','ISO'].includes(input.dateFormat))throw new BadRequestException('Choose a valid date format')
    return this.prisma.workspace.update({where:{id:workspaceId},data:{workingDays:input.workingDays===undefined?undefined:[...new Set(input.workingDays)],preferredAccountId:input.preferredAccountId,displayTimeZone:input.displayTimeZone,dateFormat:input.dateFormat}})
  }

  async get(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      include: { members: { select: { role: true, user: { select: { id: true, email: true, name: true } } } } },
    })
    if (!workspace) throw new NotFoundException('Workspace not found')
    return workspace
  }
}
