import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(workspaceId: string, userId: string, fromInput?: string, toInput?: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')

    const now = new Date()
    const from = fromInput ? new Date(fromInput) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    const to = toInput ? new Date(toInput) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999))
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new BadRequestException('Choose a valid report date range')

    const [workspace, transactions, tasks] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { defaultCurrency: true } }),
      this.prisma.transaction.findMany({
        where: {
          workspaceId,
          OR: [
            { transactionDate: { gte: from, lte: to } },
            { payments: { some: { paidAt: { gte: from, lte: to } } } },
          ],
        },
        include: { payments: { where: { paidAt: { gte: from, lte: to } } } },
      }),
      this.prisma.workTask.findMany({ where: { workspaceId, taskDate: { gte: from, lte: to } }, orderBy: { taskDate: 'asc' } }),
    ])

    type Totals = { incomeReceived: number; expensesPaid: number; reimbursablePaid: number; incomeOutstanding: number; expensesOutstanding: number; netOperating: number }
    const totals = new Map<string, Totals>()
    const categories = new Map<string, { currencyCode: string; category: string; paid: number }>()
    const get = (currency: string) => {
      if (!totals.has(currency)) totals.set(currency, { incomeReceived: 0, expensesPaid: 0, reimbursablePaid: 0, incomeOutstanding: 0, expensesOutstanding: 0, netOperating: 0 })
      return totals.get(currency)!
    }

    for (const tx of transactions) {
      if (tx.type !== 'INCOME' && tx.type !== 'EXPENSE') continue
      if (tx.status === 'CANCELLED') continue
      const currency = tx.currencyCode
      const inTransactionPeriod = tx.transactionDate >= from && tx.transactionDate <= to
      const hasPayments = tx.payments.length > 0
      const paid = hasPayments
        ? tx.payments.reduce((sum, payment) => sum + Number(payment.amount), 0)
        : tx.status === 'COMPLETED' && inTransactionPeriod ? Number(tx.originalAmount) : 0
      const outstanding = inTransactionPeriod && ['EXPECTED', 'PARTIAL', 'OVERDUE'].includes(tx.status)
        ? Math.max(0, Number(tx.originalAmount) - (hasPayments ? tx.payments.reduce((sum, payment) => sum + Number(payment.amount), 0) : 0))
        : 0
      const row = get(currency)
      if (tx.type === 'INCOME') {
        row.incomeReceived += paid
        row.incomeOutstanding += outstanding
      } else {
        row.expensesPaid += paid
        if (tx.isReimbursable) row.reimbursablePaid += paid
        row.expensesOutstanding += outstanding
        const category = tx.categoryName?.trim() || 'Uncategorised'
        const key = currency + '|' + category
        const entry = categories.get(key) ?? { currencyCode: currency, category, paid: 0 }
        entry.paid += paid
        categories.set(key, entry)
      }
    }

    const taskCurrency = workspace?.defaultCurrency ?? 'AUD'
    const taskSummary = {
      completed: tasks.filter(task => task.status === 'COMPLETED').length,
      planned: tasks.filter(task => task.status === 'PLANNED').length,
      cancelled: tasks.filter(task => task.status === 'CANCELLED').length,
      actualWages: tasks.filter(task => task.status === 'COMPLETED').reduce((sum, task) => sum + Number(task.actualWages ?? 0), 0),
      expectedWages: tasks.filter(task => task.status !== 'CANCELLED').reduce((sum, task) => sum + Number(task.expectedWages ?? 0), 0),
      kilometres: tasks.filter(task => task.status === 'COMPLETED').reduce((sum, task) => sum + Number(task.kilometres ?? 0), 0),
      reimbursements: tasks.filter(task => task.status === 'COMPLETED').reduce((sum, task) => sum + Number(task.reimbursement ?? 0), 0),
      currencyCode: taskCurrency,
    }

    for (const [currency, row] of totals) {
      row.netOperating = row.incomeReceived - (row.expensesPaid - row.reimbursablePaid)
    }
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals: Array.from(totals, ([currencyCode, row]) => ({ currencyCode, ...row })),
      expenseCategories: Array.from(categories.values()).sort((a, b) => b.paid - a.paid),
      tasks: taskSummary,
    }
  }
}
