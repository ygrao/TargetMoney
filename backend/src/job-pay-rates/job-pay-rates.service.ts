import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type RateInput = { clientName?: string; jobTitle?: string; payType?: 'HOURLY'|'DAILY'|'PER_JOB'|'PER_KILOMETRE'; rate?: string; currencyCode?: string; notes?: string; isActive?: boolean }

@Injectable()
export class JobPayRatesService {
  constructor(private readonly prisma: PrismaService) {}
  private async assertMember(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
  }
  async list(workspaceId: string, userId: string) {
    await this.assertMember(workspaceId, userId)
    return this.prisma.jobPayRate.findMany({ where: { workspaceId }, orderBy: [{ isActive: 'desc' }, { clientName: 'asc' }, { jobTitle: 'asc' }] })
  }
  async create(workspaceId: string, userId: string, input: RateInput) {
    await this.assertMember(workspaceId, userId)
    return this.prisma.jobPayRate.create({ data: {
      workspaceId, clientName: input.clientName!.trim(), jobTitle: input.jobTitle!.trim(),
      payType: input.payType!, rate: new Prisma.Decimal(input.rate!), currencyCode: (input.currencyCode || 'AUD').toUpperCase(),
      notes: input.notes?.trim() || null,
    } })
  }
  async update(workspaceId: string, rateId: string, userId: string, input: RateInput) {
    await this.assertMember(workspaceId, userId)
    const rate = await this.prisma.jobPayRate.findFirst({ where: { id: rateId, workspaceId } })
    if (!rate) throw new NotFoundException('Job pay rate not found')
    return this.prisma.jobPayRate.update({ where: { id: rateId }, data: {
      clientName: input.clientName?.trim(), jobTitle: input.jobTitle?.trim(), payType: input.payType,
      rate: input.rate === undefined ? undefined : new Prisma.Decimal(input.rate),
      currencyCode: input.currencyCode?.toUpperCase(), notes: input.notes === undefined ? undefined : input.notes.trim() || null,
      isActive: input.isActive,
    } })
  }
}
