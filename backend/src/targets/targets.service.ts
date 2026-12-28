import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, TargetPeriod } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { calculateEarningRequirement, remainingAmount } from '../finance/finance-calculations'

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
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { defaultCurrency: true, reportingCurrency:true, conversionMode:true, workingDays:true } })
    const taskCurrency = workspace?.defaultCurrency ?? 'AUD'
    const monday = new Date(today)
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
    const sunday = new Date(monday); sunday.setUTCDate(sunday.getUTCDate() + 7)
    const [targets, rows, incomes, accounts, commitments, futureIncome, unallocatedTransactions] = await Promise.all([
      this.prisma.earningsTarget.findMany({ where: { workspaceId, isActive: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gte: now } }] } }),
      this.prisma.workTask.findMany({ where: { workspaceId, taskDate: { gte: monday, lt: sunday }, status: 'COMPLETED' } }),
      this.prisma.transaction.findMany({ where: { workspaceId, type: 'INCOME', status: { in: ['PARTIAL','COMPLETED'] }, taskId: null, OR: [{ payments: { some: { paidAt: { gte: monday, lt: sunday } } } }, { payments: { none: {} }, transactionDate: { gte: monday, lt: sunday } }] }, include: { payments: { where: { paidAt: { gte: monday, lt: sunday } } } } }),
      this.prisma.account.findMany({ where: { workspaceId, isArchived: false }, select: { currencyCode: true, currentBalance: true } }),
      this.prisma.transaction.findMany({
        where: { workspaceId, type: { in: ['EXPENSE', 'LOAN_REPAYMENT'] }, status: { in: ['EXPECTED', 'PARTIAL', 'OVERDUE'] } },
        include: { payments: { select: { amount: true } }, loan: { select: { name: true } } },
        orderBy: [{ dueDate: 'asc' }, { transactionDate: 'asc' }],
      }),
      this.prisma.transaction.findMany({
        where: { workspaceId, type: 'INCOME', status: { in: ['EXPECTED', 'PARTIAL', 'OVERDUE'] } },
        include: { payments: { select: { amount: true } } },
        orderBy: [{ dueDate: 'asc' }, { transactionDate: 'asc' }],
      }),
      this.prisma.transaction.findMany({
        where: { workspaceId, type: { in: ['INCOME', 'EXPENSE', 'LOAN_REPAYMENT'] }, OR: [{ payments: { some: { accountId: null } } }, { payments: { none: {} }, accountId: null, status: 'COMPLETED' }] },
        include: { payments: { where: { accountId: null }, select: { amount: true } } },
      }),
    ])
    const earnings = new Map<string, number>()
    for (const task of rows) if (task.actualWages) earnings.set(task.currencyCode??taskCurrency, (earnings.get(task.currencyCode??taskCurrency) ?? 0) + Number(task.actualWages))
    for (const tx of incomes) {
      const amount = tx.payments.length ? tx.payments.reduce((sum, p) => sum + Number(p.amount), 0) : tx.status === 'COMPLETED' ? Number(tx.originalAmount) : 0
      earnings.set(tx.currencyCode, (earnings.get(tx.currencyCode) ?? 0) + amount)
    }
    const balanceByCurrency = new Map<string, number>()
    for (const account of accounts) balanceByCurrency.set(account.currencyCode, (balanceByCurrency.get(account.currencyCode) ?? 0) + Number(account.currentBalance))
    // Payments without an account are tracked as unallocated cash so they still affect the available-funds calculation.
    for (const tx of unallocatedTransactions) {
      const amount = tx.payments.length ? tx.payments.reduce((sum, payment) => sum + Number(payment.amount), 0) : Number(tx.originalAmount)
      const direction = tx.type === 'INCOME' ? 1 : -1
      balanceByCurrency.set(tx.currencyCode, (balanceByCurrency.get(tx.currencyCode) ?? 0) + direction * amount)
    }
    const workdaysFor = (currencyCode: string): number[] => {
      const target = targets.find(t => t.currencyCode === currencyCode)
      const raw = workspace?.workingDays ?? target?.availableDays
      return Array.isArray(raw) ? raw.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6) : [1, 2, 3, 4, 5]
    }
    const countWorkdays = (from: Date, to: Date, days: number[]) => {
      let count = 0
      const cursor = new Date(from)
      while (cursor <= to) {
        if (days.includes(cursor.getUTCDay())) count++
        cursor.setUTCDate(cursor.getUTCDate() + 1)
      }
      return count
    }
    const pendingByCurrency = new Map<string, { id: string; description: string; type: string; dueDate: Date; amount: number }[]>()
    const incomingByCurrency = new Map<string, { dueDate: Date; amount: number; confirmed: boolean }[]>()
    for (const tx of commitments) {
      const paid = tx.payments.reduce((sum, p) => sum + Number(p.amount), 0)
      const remaining = remainingAmount(Number(tx.originalAmount), paid)
      if (remaining <= 0) continue
      const rawDue = tx.dueDate ?? tx.transactionDate
      const due = new Date(Date.UTC(rawDue.getUTCFullYear(), rawDue.getUTCMonth(), rawDue.getUTCDate()))
      const dueDate = due < today ? today : due
      const list = pendingByCurrency.get(tx.currencyCode) ?? []
      list.push({ id: tx.id, description: tx.description || (tx.loan?.name ? 'Loan repayment – ' + tx.loan.name : 'Upcoming payment'), type: tx.type, dueDate, amount: remaining })
      pendingByCurrency.set(tx.currencyCode, list)
    }
    for (const tx of futureIncome) {
      const paid = tx.payments.reduce((sum, p) => sum + Number(p.amount), 0)
      const remaining = Math.max(0, Number(tx.originalAmount) - paid)
      if (remaining <= 0) continue
      const rawDue = tx.dueDate ?? tx.transactionDate
      const parsed = new Date(Date.UTC(rawDue.getUTCFullYear(), rawDue.getUTCMonth(), rawDue.getUTCDate()))
      const dueDate = parsed < today ? today : parsed
      const list = incomingByCurrency.get(tx.currencyCode) ?? []
      list.push({ dueDate, amount: remaining, confirmed: tx.isConfirmed })
      incomingByCurrency.set(tx.currencyCode, list)
    }
    const expenseRequirements: any[] = []
    const calculateGroup = (currencyCode:string, items:NonNullable<ReturnType<typeof pendingByCurrency.get>>, availableBalance:number, receipts:NonNullable<ReturnType<typeof incomingByCurrency.get>>, recordRows=true) => {
      items.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
      let cumulativeOutflows = 0
      let previousRequired = 0
      let previousExpectedRequired = 0
      const incoming = receipts.sort((a,b) => a.dueDate.getTime()-b.dueDate.getTime())
      const workdays = workdaysFor(currencyCode)
      const expenseRows = items.map(item => {
        cumulativeOutflows += item.amount
        const incomeByDate = incoming.filter(receipt => receipt.dueDate <= item.dueDate)
        const confirmedIncome = incomeByDate.filter(receipt => receipt.confirmed).reduce((sum, receipt) => sum + receipt.amount, 0)
        const expectedIncome = incomeByDate.reduce((sum, receipt) => sum + receipt.amount, 0)
        const remainingWorkdays = countWorkdays(today, item.dueDate, workdays)
        const requirement = calculateEarningRequirement(cumulativeOutflows, availableBalance, confirmedIncome, expectedIncome, remainingWorkdays)
        const requiredByDate = requirement.conservativeRequired
        const expectedRequiredByDate = requirement.expectedRequired
        const additionalEarnings = Math.max(0, requiredByDate - previousRequired)
        const expectedAdditionalEarnings = Math.max(0, expectedRequiredByDate - previousExpectedRequired)
        previousRequired = Math.max(previousRequired, requiredByDate)
        previousExpectedRequired = Math.max(previousExpectedRequired, expectedRequiredByDate)
        const row = {
          id: item.id, description: item.description, type: item.type, dueDate: item.dueDate.toISOString(), currencyCode,
          remainingAmount: Number(item.amount.toFixed(2)), availableBalance: Number(availableBalance.toFixed(2)),
          confirmedIncomingByDate: Number(confirmedIncome.toFixed(2)), expectedIncomingByDate: Number(expectedIncome.toFixed(2)),
          requiredByDate: Number(requiredByDate.toFixed(2)), additionalEarnings: Number(additionalEarnings.toFixed(2)),
          expectedRequiredByDate: Number(expectedRequiredByDate.toFixed(2)), expectedAdditionalEarnings: Number(expectedAdditionalEarnings.toFixed(2)),
          remainingWorkdays, requiredPerWorkday: Number((remainingWorkdays > 0 ? requiredByDate / remainingWorkdays : requiredByDate).toFixed(2)),
          expectedRequiredPerWorkday: Number((remainingWorkdays > 0 ? expectedRequiredByDate / remainingWorkdays : expectedRequiredByDate).toFixed(2)),
        }
        if (recordRows) expenseRequirements.push(row)
        return row
      })
      const totalOutflows = items.reduce((sum, item) => sum + item.amount, 0)
      const finalDueDate = items[items.length - 1]?.dueDate ?? today
      const incomingByFinalDate = incoming.filter(receipt => receipt.dueDate <= finalDueDate)
      const confirmedIncoming = incomingByFinalDate.filter(receipt => receipt.confirmed).reduce((sum, receipt) => sum + receipt.amount, 0)
      const expectedIncoming = incomingByFinalDate.reduce((sum, receipt) => sum + receipt.amount, 0)
      const remainingWorkdays = countWorkdays(today, finalDueDate, workdays)
      const consolidated = calculateEarningRequirement(totalOutflows, availableBalance, confirmedIncoming, expectedIncoming, remainingWorkdays)
      const consolidatedRequired = Math.max(consolidated.conservativeRequired,previousRequired)
      const expectedConsolidatedRequired = Math.max(consolidated.expectedRequired,previousExpectedRequired)
      return {
        currencyCode, availableBalance: Number(availableBalance.toFixed(2)), upcomingOutflows: Number(totalOutflows.toFixed(2)),
        confirmedIncoming: Number(confirmedIncoming.toFixed(2)), expectedIncoming: Number(expectedIncoming.toFixed(2)),
        consolidatedRequired: Number(consolidatedRequired.toFixed(2)), expectedConsolidatedRequired: Number(expectedConsolidatedRequired.toFixed(2)),
        dueDate: finalDueDate.toISOString(), remainingWorkdays,
        requiredPerWorkday: Number((remainingWorkdays > 0 ? consolidatedRequired / remainingWorkdays : consolidatedRequired).toFixed(2)),
        expectedRequiredPerWorkday: Number((remainingWorkdays > 0 ? expectedConsolidatedRequired / remainingWorkdays : expectedConsolidatedRequired).toFixed(2)),
        expenses: expenseRows,
      }
    }
    const consolidatedRequirements = [...pendingByCurrency.entries()].map(([currency,items])=>calculateGroup(currency,items,balanceByCurrency.get(currency)??0,incomingByCurrency.get(currency)??[])).sort((a,b)=>a.currencyCode.localeCompare(b.currencyCode))
    const reportingCurrency = workspace?.reportingCurrency ?? taskCurrency
    const missing = new Set<string>()
    const convert = async (value:number,currency:string,date:Date) => {
      if (!value || currency===reportingCurrency) return value
      const effectiveAt = workspace?.conversionMode==='CURRENT' ? now : date
      const [a,b] = await Promise.all([
        this.prisma.exchangeRate.findFirst({where:{workspaceId,baseCurrency:currency,quoteCurrency:reportingCurrency,effectiveAt:{lte:effectiveAt}},orderBy:{effectiveAt:'desc'}}),
        this.prisma.exchangeRate.findFirst({where:{workspaceId,baseCurrency:reportingCurrency,quoteCurrency:currency,effectiveAt:{lte:effectiveAt}},orderBy:{effectiveAt:'desc'}})
      ])
      const rate = a && (!b || a.effectiveAt>=b.effectiveAt) ? Number(a.rate) : b ? 1/Number(b.rate) : null
      if (rate===null) {missing.add(currency);return 0}
      return value*rate
    }
    let reportingBalance=0
    const reportingItems:NonNullable<ReturnType<typeof pendingByCurrency.get>>=[]
    const reportingReceipts:NonNullable<ReturnType<typeof incomingByCurrency.get>>=[]
    for (const [currency,amount] of balanceByCurrency) reportingBalance+=await convert(amount,currency,now)
    for (const [currency,items] of pendingByCurrency) for (const item of items) reportingItems.push({...item,amount:await convert(item.amount,currency,item.dueDate<now?now:item.dueDate)})
    for (const [currency,items] of incomingByCurrency) for (const item of items) reportingReceipts.push({...item,amount:await convert(item.amount,currency,item.dueDate<now?now:item.dueDate)})
    const reportingRequirement = missing.size||!reportingItems.length ? null : calculateGroup(reportingCurrency,reportingItems,reportingBalance,reportingReceipts,false)
    return {
      asOf: now.toISOString(), weekStarts: monday.toISOString(), weekEnds: new Date(sunday.getTime()-1).toISOString(),
      targets: targets.map(t => {
        const days = Array.isArray(t.availableDays) ? t.availableDays.filter(x => Number.isInteger(x) && Number(x) >= 0 && Number(x) <= 6).map(Number) : [1,2,3,4,5]
        const workdays = days.length
        const completedWorkdays = days.filter(d => { const date = new Date(monday); date.setUTCDate(date.getUTCDate()+((d+6)%7)); return date < today }).length
        const earned = earnings.get(t.currencyCode) ?? 0
        const amount = Number(t.targetAmount)
        const weeklyTarget = t.period === 'WEEKLY' ? amount : amount * workdays
        const targetToDate = t.period === 'WEEKLY' ? amount * (completedWorkdays / Math.max(workdays,1)) : amount * completedWorkdays
        const remainingDays = days.filter(d => { const date = new Date(monday); date.setUTCDate(date.getUTCDate()+((d+6)%7)); return date >= today }).length
        const remaining = Math.max(weeklyTarget-earned,0)
        return { id:t.id, name:t.name, period:t.period, targetAmount:amount, currencyCode:t.currencyCode, availableDays:days, workdays, completedWorkdays, earned, weeklyTarget, targetToDate, remaining, requiredPerRemainingDay:remainingDays ? remaining/remainingDays : remaining, remainingDays, progress:weeklyTarget ? Math.min(100,earned/weeklyTarget*100) : 0 }
      }),
      expenseRequirements: expenseRequirements.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()),
      consolidatedRequirements, reportingRequirement, reportingMissingCurrencies:[...missing],
    }
  }
}
