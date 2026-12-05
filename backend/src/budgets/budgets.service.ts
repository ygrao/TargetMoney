import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type BudgetInput = { name?: string; amount?: string; currencyCode?: string; categoryName?: string | null; periodStart?: string; periodEnd?: string; isActive?: boolean }

@Injectable()
export class BudgetsService {
  constructor(private readonly prisma: PrismaService) {}
  private async assertMember(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
  }
  async list(workspaceId: string, userId: string) {
    await this.assertMember(workspaceId, userId)
    const budgets = await this.prisma.budget.findMany({ where: { workspaceId }, orderBy: [{ isActive: 'desc' }, { periodStart: 'desc' }] })
    const expenses = await this.prisma.transaction.findMany({
      where: { workspaceId, type: 'EXPENSE', status: { not: 'CANCELLED' } },
      include: { payments: true },
    })
    return budgets.map(budget => {
      const start = budget.periodStart.getTime()
      const end = budget.periodEnd.getTime()
      const spent = expenses.reduce((sum, tx) => {
        if (tx.currencyCode !== budget.currencyCode) return sum
        if (budget.categoryName && (tx.categoryName ?? '').trim().toLowerCase() !== budget.categoryName.trim().toLowerCase()) return sum
        const inPeriod = (date: Date) => date.getTime() >= start && date.getTime() <= end
        const payments = tx.payments.filter(p => inPeriod(p.paidAt))
        const paid = tx.payments.length
          ? payments.reduce((value, payment) => value.add(payment.amount), new Prisma.Decimal(0))
          : tx.status === 'COMPLETED' && inPeriod(tx.transactionDate) ? tx.originalAmount : new Prisma.Decimal(0)
        return sum + Number(paid)
      }, 0)
      const amount = Number(budget.amount)
      return { ...budget, spent: Number(spent.toFixed(2)), remaining: Number((amount - spent).toFixed(2)), percentUsed: amount ? Number((spent / amount * 100).toFixed(1)) : 0 }
    })
  }
  async create(workspaceId: string, userId: string, input: BudgetInput) {
    await this.assertMember(workspaceId, userId)
    if (new Date(input.periodEnd!) < new Date(input.periodStart!)) throw new BadRequestException('End date must be on or after start date')
    return this.prisma.budget.create({ data: {
      workspaceId, name: input.name!.trim(), amount: new Prisma.Decimal(input.amount!),
      currencyCode: input.currencyCode!.toUpperCase(), categoryName: input.categoryName?.trim() || null,
      periodStart: new Date(input.periodStart!), periodEnd: new Date(input.periodEnd!), isActive: true,
    } })
  }
  async update(workspaceId: string, id: string, userId: string, input: BudgetInput) {
    await this.assertMember(workspaceId, userId)
    const existing = await this.prisma.budget.findFirst({ where: { id, workspaceId } })
    if (!existing) throw new NotFoundException('Budget not found')
    const start = input.periodStart ? new Date(input.periodStart) : existing.periodStart
    const end = input.periodEnd ? new Date(input.periodEnd) : existing.periodEnd
    if (end < start) throw new BadRequestException('End date must be on or after start date')
    return this.prisma.budget.update({ where: { id }, data: {
      name: input.name === undefined ? undefined : input.name.trim(),
      amount: input.amount === undefined ? undefined : new Prisma.Decimal(input.amount),
      currencyCode: input.currencyCode?.toUpperCase(),
      categoryName: input.categoryName === undefined ? undefined : input.categoryName?.trim() || null,
      periodStart: input.periodStart ? start : undefined, periodEnd: input.periodEnd ? end : undefined,
      isActive: input.isActive,
    } })
  }
}