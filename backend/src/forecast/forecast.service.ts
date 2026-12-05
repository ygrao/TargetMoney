import { ForbiddenException, Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class ForecastService {
  constructor(private readonly prisma: PrismaService) {}

  async get(workspaceId: string, userId: string, days = 30) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
    const horizonDays = [7, 14, 30, 60, 90].includes(days) ? days : 30
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const end = new Date(start)
    end.setDate(end.getDate() + horizonDays)
    const [accounts, transactions] = await Promise.all([
      this.prisma.account.findMany({ where: { workspaceId, isArchived: false }, select: { id: true, name: true, currencyCode: true, currentBalance: true } }),
      this.prisma.transaction.findMany({
        where: { workspaceId, type: { in: ['INCOME', 'EXPENSE'] }, status: { in: ['EXPECTED', 'PARTIAL', 'OVERDUE'] } },
        include: { payments: { select: { amount: true } } },
        orderBy: [{ dueDate: 'asc' }, { transactionDate: 'asc' }],
      }),
    ])
    const currencies = new Set(accounts.map(a => a.currencyCode))
    for (const transaction of transactions) currencies.add(transaction.currencyCode)
    const results = [...currencies].sort().map(currencyCode => {
      const openingBalance = accounts.filter(a => a.currencyCode === currencyCode).reduce((sum, a) => sum + Number(a.currentBalance), 0)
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
          if (event.type === 'EXPENSE') {
            conservative -= event.amount
            expected -= event.amount
          } else {
            expected += event.amount
            if (event.confirmed) conservative += event.amount
          }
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
        conservativeLowest: Math.min(...daily.map(d => d.conservative)),
        expectedLowest: Math.min(...daily.map(d => d.expected)),
        firstShortfall, firstExpectedShortfall, daily,
      }
    })
    return { days: horizonDays, from: start.toISOString(), to: end.toISOString(), currencies: results }
  }
}
