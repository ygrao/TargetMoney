import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { requireWorkspaceAccess } from '../workspaces/workspace-access'

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private async rate(workspaceId: string, from: string, to: string, at: Date, mode: string): Promise<number | null> {
    if (from === to) return 1
    const effectiveAt = mode === 'CURRENT' ? new Date() : at
    const [direct, inverse] = await Promise.all([
      this.prisma.exchangeRate.findFirst({ where: { workspaceId, baseCurrency: from, quoteCurrency: to, effectiveAt: { lte: effectiveAt } }, orderBy: { effectiveAt: 'desc' } }),
      this.prisma.exchangeRate.findFirst({ where: { workspaceId, baseCurrency: to, quoteCurrency: from, effectiveAt: { lte: effectiveAt } }, orderBy: { effectiveAt: 'desc' } }),
    ])
    if (direct && inverse) return direct.effectiveAt >= inverse.effectiveAt ? Number(direct.rate) : 1 / Number(inverse.rate)
    if (direct) return Number(direct.rate)
    return inverse ? 1 / Number(inverse.rate) : null
  }

  async summary(workspaceId: string, userId: string, fromInput?: string, toInput?: string, exporting = false) {
    const access = await requireWorkspaceAccess(this.prisma, workspaceId, userId)
    if (exporting && !access.finance.exportReports) throw new ForbiddenException({ code: 'PLAN_LIMIT', message: 'CSV and Excel report exports require Premium or Pro.' })

    const now = new Date()
    const from = fromInput ? new Date(fromInput) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    const to = toInput ? new Date(toInput) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999))
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new BadRequestException('Choose a valid report date range')
    // Local calendar periods are encoded as ISO timestamps by the browser.
    // Allow a two-hour DST tolerance for a 31-day period without enabling
    // quarterly/yearly reports on Free.
    const maxDays = access.finance.reportDays
    if (maxDays !== null && to.getTime() - from.getTime() + 1 > maxDays * 86400000 + 2 * 3600000) {
      throw new ForbiddenException({ code: 'PLAN_LIMIT', message: 'Free reports cover up to 31 days. Longer reports require Premium or Pro.' })
    }


    const [workspace, transactions, tasks, loans] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { defaultCurrency: true, reportingCurrency: true, conversionMode: true } }),
      this.prisma.transaction.findMany({
        where: {
          workspaceId,
          OR: [
            { transactionDate: { gte: from, lte: to } },
            { dueDate: { gte: from, lte: to } },
            { payments: { some: { paidAt: { gte: from, lte: to } } } },
          ],
        },
        include: { payments: true },
      }),
      this.prisma.workTask.findMany({ where: { workspaceId, taskDate: { gte: from, lte: to } }, orderBy: { taskDate: 'asc' } }),
      this.prisma.loan.findMany({ where: { workspaceId }, include: { transactions: { include: { payments: true } } } }),
    ])

    const reportingCurrency = workspace?.reportingCurrency ?? 'AUD'
    const conversionMode = workspace?.conversionMode ?? 'HISTORICAL'
    type Totals = { incomeReceived: number; expensesPaid: number; reimbursablePaid: number; incomeOutstanding: number; expensesOutstanding: number; netOperating: number }
    const totals = new Map<string, Totals>()
    const categories = new Map<string, { currencyCode: string; category: string; paid: number }>()
    const reporting: Totals = { incomeReceived: 0, expensesPaid: 0, reimbursablePaid: 0, incomeOutstanding: 0, expensesOutstanding: 0, netOperating: 0 }
    const missingCurrencies = new Set<string>()
    const get = (currency: string) => {
      if (!totals.has(currency)) totals.set(currency, { incomeReceived: 0, expensesPaid: 0, reimbursablePaid: 0, incomeOutstanding: 0, expensesOutstanding: 0, netOperating: 0 })
      return totals.get(currency)!
    }
    const convert = async (amount: number, currency: string, at: Date) => {
      const rate = await this.rate(workspaceId, currency, reportingCurrency, at, conversionMode)
      if (rate === null) { if (amount !== 0) missingCurrencies.add(currency); return null }
      return amount * rate
    }

    for (const tx of transactions) {
      if (tx.type !== 'INCOME' && tx.type !== 'EXPENSE') continue
      if (tx.status === 'CANCELLED') continue
      const currency = tx.currencyCode
      const relevantDate = tx.dueDate ?? tx.transactionDate
      const inTransactionPeriod = (tx.transactionDate >= from && tx.transactionDate <= to) || (relevantDate >= from && relevantDate <= to)
      const periodPayments = tx.payments.filter(payment => payment.paidAt >= from && payment.paidAt <= to)
      const paid = periodPayments.length
        ? periodPayments.reduce((sum, payment) => sum + Number(payment.amount), 0)
        : tx.payments.length === 0 && tx.status === 'COMPLETED' && tx.transactionDate >= from && tx.transactionDate <= to ? Number(tx.originalAmount) : 0
      const paidAsOfEnd = tx.payments.filter(payment => payment.paidAt <= to).reduce((sum, payment) => sum + Number(payment.amount), 0)
      const outstanding = inTransactionPeriod && ['EXPECTED', 'PARTIAL', 'OVERDUE'].includes(tx.status)
        ? Math.max(0, Number(tx.originalAmount) - paidAsOfEnd)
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

      if (periodPayments.length) {
        for (const payment of periodPayments) {
          const converted = await convert(Number(payment.amount), currency, payment.paidAt)
          if (converted !== null) {
            if (tx.type === 'INCOME') reporting.incomeReceived += converted
            else {
              reporting.expensesPaid += converted
              if (tx.isReimbursable) reporting.reimbursablePaid += converted
            }
          }
        }
      } else if (paid > 0) {
        const converted = await convert(paid, currency, tx.transactionDate)
        if (converted !== null) {
          if (tx.type === 'INCOME') reporting.incomeReceived += converted
          else {
            reporting.expensesPaid += converted
            if (tx.isReimbursable) reporting.reimbursablePaid += converted
          }
        }
      }
      if (outstanding > 0) {
        const rateDate = tx.dueDate ?? tx.transactionDate
        const converted = await convert(outstanding, currency, rateDate)
        if (converted !== null) {
          if (tx.type === 'INCOME') reporting.incomeOutstanding += converted
          else reporting.expensesOutstanding += converted
        }
      }
    }

    const loanRows = []
    let reportingLoanPaid = 0
    const loanMissing = new Set<string>()
    for (const loan of loans) {
      let paid = 0, periodPaid = 0, upcoming = 0
      for (const tx of loan.transactions) {
        const payments: {amount:Prisma.Decimal;paidAt:Date}[] = tx.payments.length ? tx.payments : tx.status === 'COMPLETED' ? [{ amount: tx.originalAmount, paidAt: tx.transactionDate }] : []
        const transactionPaid = payments.reduce((n,p) => n + Number(p.amount),0)
        paid += transactionPaid
        if (['EXPECTED','PARTIAL','OVERDUE'].includes(tx.status)) upcoming += Math.max(0,Number(tx.originalAmount)-transactionPaid)
        for (const p of payments) if (p.paidAt >= from && p.paidAt <= to) {
          periodPaid += Number(p.amount)
          const rate = await this.rate(workspaceId,loan.currencyCode,reportingCurrency,p.paidAt,conversionMode)
          if (rate === null) loanMissing.add(loan.currencyCode)
          else reportingLoanPaid += Number(p.amount)*rate
        }
      }
      loanRows.push({id:loan.id,name:loan.name,currencyCode:loan.currencyCode,originalAmount:Number(loan.originalAmount),paidInPeriod:periodPaid,outstandingAmount:Math.max(0,Number(loan.originalAmount)-paid),upcomingAmount:upcoming})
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

    for (const row of totals.values()) row.netOperating = row.incomeReceived - (row.expensesPaid - row.reimbursablePaid)
    reporting.netOperating = reporting.incomeReceived - (reporting.expensesPaid - reporting.reimbursablePaid)
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      reportingCurrency,
      conversionMode,
      reportingTotals: missingCurrencies.size ? null : reporting,
      missingCurrencies: [...missingCurrencies].sort(),
      totals: Array.from(totals, ([currencyCode, row]) => ({ currencyCode, ...row })),
      expenseCategories: Array.from(categories.values()).sort((a, b) => b.paid - a.paid),
      tasks: taskSummary,
      loans: loanRows,
      loanPaymentsReporting: loanMissing.size ? null : reportingLoanPaid,
      loanMissingCurrencies: [...loanMissing],
      netCashAfterLoans: loanMissing.size || missingCurrencies.size ? null : reporting.incomeReceived - reporting.expensesPaid - reportingLoanPaid,
    }
  }
}
