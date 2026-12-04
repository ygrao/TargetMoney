import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, TargetPeriod } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type TargetInput = { name?: string; period?: TargetPeriod; targetAmount?: string; currencyCode?: string; availableDays?: number[]; startsAt?: string; endsAt?: string | null; isActive?: boolean }

@Injectable()
export class TargetsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
  }

  async list(workspaceId: string, userId: string) {
    await this.assertMember(workspaceId, userId)
    return this.prisma.earningsTarget.findMany({ where: { workspaceId }, orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] })
  }

  async create(workspaceId: string, userId: string, input: TargetInput) {
    await this.assertMember(workspaceId, userId)
    if (!input.name?.trim() || !input.period || !input.targetAmount || !input.currencyCode || !input.startsAt) throw new BadRequestException('Name, period, target amount, currency and start date are required')
    return this.prisma.earningsTarget.create({ data: {
      workspaceId, name: input.name.trim(), period: input.period, targetAmount: new Prisma.Decimal(input.targetAmount),
      currencyCode: input.currencyCode.toUpperCase(), availableDays: input.availableDays ?? [1,2,3,4,5],
      startsAt: new Date(input.startsAt), endsAt: input.endsAt ? new Date(input.endsAt) : null, isActive: input.isActive ?? true,
    } })
  }

  async update(workspaceId: string, userId: string, id: string, input: TargetInput) {
    await this.assertMember(workspaceId, userId)
    const existing = await this.prisma.earningsTarget.findFirst({ where: { id, workspaceId } })
    if (!existing) throw new NotFoundException('Earnings target not found')
    return this.prisma.earningsTarget.update({ where: { id }, data: {
      name: input.name === undefined ? undefined : input.name.trim(),
      period: input.period, targetAmount: input.targetAmount === undefined ? undefined : new Prisma.Decimal(input.targetAmount),
      currencyCode: input.currencyCode?.toUpperCase(), availableDays: input.availableDays,
      startsAt: input.startsAt ? new Date(input.startsAt) : undefined,
      endsAt: input.endsAt === undefined ? undefined : input.endsAt ? new Date(input.endsAt) : null,
      isActive: input.isActive,
    } })
  }

  async summary(workspaceId: string, userId: string) {
    await this.assertMember(workspaceId, userId)
    const now = new Date()
    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { defaultCurrency: true } })
    const taskCurrency = workspace?.defaultCurrency ?? 'AUD'
    const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    const day = monday.getUTCDay()
    monday.setUTCDate(monday.getUTCDate() - ((day + 6) % 7))
    const sunday = new Date(monday); sunday.setUTCDate(sunday.getUTCDate() + 7)
    const targets = await this.prisma.earningsTarget.findMany({ where: { workspaceId, isActive: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gte: now } }] } })
    const rows = await this.prisma.workTask.findMany({ where: { workspaceId, taskDate: { gte: monday, lt: sunday }, status: 'COMPLETED' } })
    const incomes = await this.prisma.transaction.findMany({ where: { workspaceId, type: 'INCOME', status: { in: ['PARTIAL','COMPLETED'] }, taskId: null, OR: [{ payments: { some: { paidAt: { gte: monday, lt: sunday } } } }, { payments: { none: {} }, transactionDate: { gte: monday, lt: sunday } }] }, include: { payments: { where: { paidAt: { gte: monday, lt: sunday } } } } })
    const earnings = new Map<string, number>()
    for (const task of rows) if (task.actualWages) {
      const key = taskCurrency
      earnings.set(key, (earnings.get(key) ?? 0) + Number(task.actualWages))
    }
    for (const tx of incomes) {
      const amount = tx.payments.length ? tx.payments.reduce((sum, p) => sum + Number(p.amount), 0) : tx.status === 'COMPLETED' ? Number(tx.originalAmount) : 0
      earnings.set(tx.currencyCode, (earnings.get(tx.currencyCode) ?? 0) + amount)
    }
    return {
      weekStarts: monday.toISOString(), weekEnds: new Date(sunday.getTime()-1).toISOString(),
      targets: targets.map(t => {
        const days = Array.isArray(t.availableDays) ? t.availableDays.filter(x => Number.isInteger(x) && Number(x) >= 0 && Number(x) <= 6).map(Number) : [1,2,3,4,5]
        const workdays = days.length
        const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
        const completedWorkdays = days.filter(d => { const date = new Date(monday); date.setUTCDate(date.getUTCDate()+d); return date < todayStart }).length
        const earned = earnings.get(t.currencyCode) ?? 0
        const amount = Number(t.targetAmount)
        const weeklyTarget = t.period === 'WEEKLY' ? amount : amount * workdays
        const targetToDate = t.period === 'WEEKLY' ? amount * (completedWorkdays / Math.max(workdays,1)) : amount * completedWorkdays
        const remainingDays = days.filter(d => { const date = new Date(monday); date.setUTCDate(date.getUTCDate()+d); return date >= todayStart }).length
        const remaining = Math.max(weeklyTarget-earned,0)
        return { id:t.id, name:t.name, period:t.period, targetAmount:amount, currencyCode:t.currencyCode, availableDays:days, workdays, completedWorkdays, earned, weeklyTarget, targetToDate, remaining, requiredPerRemainingDay:remainingDays ? remaining/remainingDays : remaining, remainingDays, progress:weeklyTarget ? Math.min(100,earned/weeklyTarget*100) : 0 }
      })
    }
  }
}
