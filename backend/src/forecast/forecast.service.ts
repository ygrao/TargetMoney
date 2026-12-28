import { ForbiddenException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { applyForecastEvent } from '../finance/finance-calculations'

@Injectable()
export class ForecastService {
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

  async get(workspaceId: string, userId: string, days = 30) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
    const horizonDays = [7, 14, 30, 60, 90].includes(days) ? days : 30
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const end = new Date(start)
    end.setDate(end.getDate() + horizonDays)
    const [workspace, accounts, transactions, unallocatedTransactions] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { reportingCurrency: true, conversionMode: true } }),
      this.prisma.account.findMany({ where: { workspaceId, isArchived: false }, include: { payments: { include: { transaction: { select: { type: true } } }, orderBy: { paidAt: 'asc' } } } }),
      this.prisma.transaction.findMany({
        where: { workspaceId, type: { in: ['INCOME', 'EXPENSE', 'LOAN_REPAYMENT'] }, status: { in: ['EXPECTED', 'PARTIAL', 'OVERDUE'] } },
        include: { payments: { select: { amount: true } } },
        orderBy: [{ dueDate: 'asc' }, { transactionDate: 'asc' }],
      }),
      this.prisma.transaction.findMany({
        where: { workspaceId, type: { in: ['INCOME', 'EXPENSE', 'LOAN_REPAYMENT'] }, OR: [{ payments: { some: { accountId: null } } }, { payments: { none: {} }, accountId: null, status: 'COMPLETED' }] },
        include: { payments: { where: { accountId: null }, select: { amount: true, paidAt: true } } },
      }),
    ])
    const unallocatedByCurrency = new Map<string, number>()
    for (const transaction of unallocatedTransactions) {
      const amount = transaction.payments.length
        ? transaction.payments.reduce((sum, payment) => sum + Number(payment.amount), 0)
        : Number(transaction.originalAmount)
      const direction = transaction.type === 'INCOME' ? 1 : -1
      unallocatedByCurrency.set(transaction.currencyCode, (unallocatedByCurrency.get(transaction.currencyCode) ?? 0) + direction * amount)
    }
    const currencies = new Set(accounts.map(a => a.currencyCode))
    for (const transaction of transactions) currencies.add(transaction.currencyCode)
    for (const transaction of unallocatedTransactions) currencies.add(transaction.currencyCode)
    const results = [...currencies].sort().map(currencyCode => {
      const openingBalance = accounts.filter(a => a.currencyCode === currencyCode).reduce((sum, a) => sum + Number(a.currentBalance), 0) + (unallocatedByCurrency.get(currencyCode) ?? 0)
      const events = transactions.filter(t => t.currencyCode === currencyCode).flatMap(t => {
        const paid = t.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))
        const remaining = Math.max(0, Number(t.originalAmount.sub(paid)))
        if (remaining <= 0) return []
        const rawDate = t.dueDate || t.transactionDate
        const eventDate = new Date(rawDate.getFullYear(), rawDate.getMonth(), rawDate.getDate())
        const date = eventDate < start ? start : eventDate
        if (date > end) return []
        return [{ date, type: t.type, amount: remaining, confirmed: t.isConfirmed, description: t.description, status: t.status }]
      }).sort((a, b) => a.date.getTime() - b.date.getTime())
      const daily: { date: string; conservative: number; expected: number }[] = []
      let conservative = openingBalance
      let expected = openingBalance
      let firstShortfall: string | null = null
      let firstExpectedShortfall: string | null = null
      for (let offset = 0; offset <= horizonDays; offset++) {
        const day = new Date(start)
        day.setDate(start.getDate() + offset)
        for (const event of events.filter(e => e.date.getTime() === day.getTime())) {
          const next = applyForecastEvent(
            { conservative, expected },
            { type: event.type as 'INCOME' | 'EXPENSE' | 'LOAN_REPAYMENT', amount: event.amount, confirmed: event.confirmed },
          )
          conservative = next.conservative
          expected = next.expected
        }
        const date = day.toISOString().slice(0, 10)
        if (conservative < 0 && !firstShortfall) firstShortfall = date
        if (expected < 0 && !firstExpectedShortfall) firstExpectedShortfall = date
        daily.push({ date, conservative: Number(conservative.toFixed(2)), expected: Number(expected.toFixed(2)) })
      }
      return {
        currencyCode, openingBalance: Number(openingBalance.toFixed(2)),
        conservativeClosing: daily[daily.length - 1]?.conservative ?? openingBalance,
        expectedClosing: daily[daily.length - 1]?.expected ?? openingBalance,
        conservativeLowest: Math.min(openingBalance, ...daily.map(d => d.conservative)),
        expectedLowest: Math.min(openingBalance, ...daily.map(d => d.expected)),
        firstShortfall, firstExpectedShortfall, daily,
      }
    })
    const reportingCurrency = workspace?.reportingCurrency ?? 'AUD'
    const conversionMode = workspace?.conversionMode ?? 'HISTORICAL'
    const reportingMissing = new Set<string>()
    let reportingConservative = 0
    let reportingExpected = 0
    for (const account of accounts) {
      let convertedOpening = 0
      if (account.currencyCode === reportingCurrency) {
        convertedOpening = Number(account.currentBalance)
      } else if (conversionMode === 'CURRENT') {
        const rate = await this.rate(workspaceId, account.currencyCode, reportingCurrency, now, 'CURRENT')
        if (rate === null) reportingMissing.add(account.currencyCode)
        else convertedOpening += Number(account.currentBalance) * rate
      } else {
        const opening = Number(account.openingBalance)
        if (opening !== 0) {
          const rate = await this.rate(workspaceId, account.currencyCode, reportingCurrency, account.openingDate, 'HISTORICAL')
          if (rate === null) reportingMissing.add(account.currencyCode)
          else convertedOpening += opening * rate
        }
        for (const payment of account.payments) {
          if (payment.transaction.type === 'TRANSFER') continue
          const rate = await this.rate(workspaceId, account.currencyCode, reportingCurrency, payment.paidAt, 'HISTORICAL')
          if (rate === null) { reportingMissing.add(account.currencyCode); continue }
          convertedOpening += (payment.transaction.type === 'INCOME' ? 1 : -1) * Number(payment.amount) * rate
        }
      }
      reportingConservative += convertedOpening
    }
    for (const transaction of unallocatedTransactions) {
      if (conversionMode === 'CURRENT') {
        const rate = await this.rate(workspaceId, transaction.currencyCode, reportingCurrency, now, 'CURRENT')
        if (rate === null) { reportingMissing.add(transaction.currencyCode); continue }
        const amount = transaction.payments.length ? transaction.payments.reduce((sum, payment) => sum + Number(payment.amount), 0) : Number(transaction.originalAmount)
        reportingConservative += (transaction.type === 'INCOME' ? 1 : -1) * amount * rate
      } else if (transaction.payments.length) {
        for (const payment of transaction.payments) {
          const rate = await this.rate(workspaceId, transaction.currencyCode, reportingCurrency, payment.paidAt, 'HISTORICAL')
          if (rate === null) { reportingMissing.add(transaction.currencyCode); continue }
          reportingConservative += (transaction.type === 'INCOME' ? 1 : -1) * Number(payment.amount) * rate
        }
      } else {
        const rate = await this.rate(workspaceId, transaction.currencyCode, reportingCurrency, transaction.transactionDate, 'HISTORICAL')
        if (rate === null) reportingMissing.add(transaction.currencyCode)
        else reportingConservative += (transaction.type === 'INCOME' ? 1 : -1) * Number(transaction.originalAmount) * rate
      }
    }
    const reportingOpening = reportingConservative
    reportingExpected = reportingConservative
    const reportingEvents: { date: Date; type: string; amount: number; currencyCode: string; confirmed: boolean; rate: number }[] = []
    for (const transaction of transactions) {
      const paid = transaction.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))
      const remaining = Math.max(0, Number(transaction.originalAmount.sub(paid)))
      if (remaining <= 0) continue
      const rawDate = transaction.dueDate || transaction.transactionDate
      const eventDate = new Date(rawDate.getFullYear(), rawDate.getMonth(), rawDate.getDate())
      const date = eventDate < start ? start : eventDate
      if (date > end) continue
      const rateDate = conversionMode === 'CURRENT' ? now : date
      const rate = await this.rate(workspaceId, transaction.currencyCode, reportingCurrency, rateDate, conversionMode)
      if (rate === null) { reportingMissing.add(transaction.currencyCode); continue }
      reportingEvents.push({ date, type: transaction.type, amount: remaining, currencyCode: transaction.currencyCode, confirmed: transaction.isConfirmed, rate })
    }
    const reportingDaily: { date: string; conservative: number; expected: number }[] = []
    for (let offset = 0; offset <= horizonDays; offset++) {
      const day = new Date(start)
      day.setDate(start.getDate() + offset)
      for (const event of reportingEvents.filter(item => item.date.getTime() === day.getTime())) {
        if (event.type === 'EXPENSE' || event.type === 'LOAN_REPAYMENT') {
          reportingConservative -= event.amount * event.rate
          reportingExpected -= event.amount * event.rate
        } else {
          reportingExpected += event.amount * event.rate
          if (event.confirmed) reportingConservative += event.amount * event.rate
        }
      }
      reportingDaily.push({ date: day.toISOString().slice(0, 10), conservative: Number(reportingConservative.toFixed(2)), expected: Number(reportingExpected.toFixed(2)) })
    }
    const reportingUnavailable = reportingMissing.size > 0
    return {
      days: horizonDays, from: start.toISOString(), to: end.toISOString(), currencies: results,
      reportingCurrency, conversionMode, missingCurrencies: [...reportingMissing].sort(),
      reportingDaily: reportingUnavailable ? null : reportingDaily,
      reportingConservativeLowest: reportingUnavailable ? null : Math.min(reportingOpening, ...reportingDaily.map(d => d.conservative)),
      reportingExpectedLowest: reportingUnavailable ? null : Math.min(reportingOpening, ...reportingDaily.map(d => d.expected)),
      reportingConservativeClosing: reportingUnavailable ? null : reportingDaily[reportingDaily.length - 1]?.conservative ?? reportingConservative,
      reportingExpectedClosing: reportingUnavailable ? null : reportingDaily[reportingDaily.length - 1]?.expected ?? reportingExpected,
    }
  }
}
