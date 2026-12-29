import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type Frequency = 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY'
type ScheduleInput = {
  description: string
  amount: string
  currencyCode: string
  accountId?: string
  categoryName?: string
  frequency: Frequency
  interval?: number
  startsAt: string
  endsAt?: string
  notes?: string
}
const addOccurrence = (start: Date, frequency: Frequency, interval: number, index: number) => {
  const date = new Date(start)
  const steps = interval * index
  if (frequency === 'WEEKLY' || frequency === 'FORTNIGHTLY') date.setDate(date.getDate() + steps * (frequency === 'WEEKLY' ? 7 : 14))
  else {
    const months = steps * (frequency === 'MONTHLY' ? 1 : frequency === 'QUARTERLY' ? 3 : 12)
    const day = date.getDate()
    date.setDate(1)
    date.setMonth(date.getMonth() + months)
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
    date.setDate(Math.min(day, lastDay))
  }
  return date
}

@Injectable()
export class ExpenseSchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
    return member
  }

  private async generateAhead(schedule: any) {
    if (!schedule.isActive) return
    await this.prisma.$transaction(async tx => {
    // Serialize generation across members reading the same recurring schedule.
    await tx.$queryRaw`SELECT id FROM "ExpenseSchedule" WHERE id = ${schedule.id} FOR UPDATE`
    const current = await tx.expenseSchedule.findUnique({ where: { id: schedule.id } })
    if (!current?.isActive) return
    schedule = current
    const start = new Date(schedule.startsAt)
    const horizon = new Date()
    horizon.setMonth(horizon.getMonth() + 12)
    const limit = schedule.endsAt && new Date(schedule.endsAt) < horizon ? new Date(schedule.endsAt) : horizon
    const rows: { workspaceId: string; expenseScheduleId: string; type: 'EXPENSE'; status: 'EXPECTED'; description: string; categoryName: string | null; originalAmount: Prisma.Decimal; currencyCode: string; accountId: string | null; transactionDate: Date; dueDate: Date; notes: string | null }[] = []
    let index = 0
    let date = start
    while (date <= limit && index < 600) {
      rows.push({
        workspaceId: schedule.workspaceId, expenseScheduleId: schedule.id, type: 'EXPENSE', status: 'EXPECTED',
        description: schedule.description, categoryName: schedule.categoryName, originalAmount: schedule.amount,
        currencyCode: schedule.currencyCode, accountId: schedule.accountId, transactionDate: date,
        dueDate: date, notes: schedule.notes,
      })
      index += 1
      date = addOccurrence(start, schedule.frequency, schedule.interval, index)
    }
    if (rows.length) {
      // Avoid adding another expected occurrence for a date that already exists.
      // Do not rely on a new unique constraint: older production data may already
      // contain duplicate schedule/date pairs, and preserving that data is safer.
      const existing = await tx.transaction.findMany({
        where: {
          expenseScheduleId: schedule.id,
          transactionDate: { gte: start, lte: limit },
        },
        select: { transactionDate: true },
      })
      const existingDates = new Set(existing.map(item => item.transactionDate.getTime()))
      const missingRows = rows.filter(row => !existingDates.has(row.transactionDate.getTime()))
      if (missingRows.length) await tx.transaction.createMany({ data: missingRows })
    }
    await tx.expenseSchedule.update({ where: { id: schedule.id }, data: { nextDate: date } })
    })
  }

  async list(workspaceId: string, userId: string) {
    const member = await this.assertMember(workspaceId, userId)
    const schedules = await this.prisma.expenseSchedule.findMany({ where: { workspaceId }, orderBy: [{ isActive: 'desc' }, { startsAt: 'asc' }] })
    if (member.role !== 'VIEWER') for (const schedule of schedules) await this.generateAhead(schedule)
    const today=new Date();today.setHours(0,0,0,0)
    const rows=await this.prisma.expenseSchedule.findMany({where:{workspaceId},include:{transactions:{where:{status:{in:['EXPECTED','PARTIAL','OVERDUE']}},orderBy:{transactionDate:'asc'},select:{id:true,transactionDate:true,dueDate:true,originalAmount:true,payments:{select:{amount:true}}}}},orderBy:[{isActive:'desc'},{startsAt:'asc'}]})
    return rows.map(row=>{
      const open=row.transactions.map(({payments,...payment})=>({
        ...payment,
        remainingAmount:Prisma.Decimal.max(0,payment.originalAmount.sub(payments.reduce((total,p)=>total.add(p.amount),new Prisma.Decimal(0)))).toString(),
      })).filter(payment=>new Prisma.Decimal(payment.remainingAmount).gt(0))
        .sort((a,b)=>(a.dueDate??a.transactionDate).getTime()-(b.dueDate??b.transactionDate).getTime())
      const overdueTransactions=open.filter(t=>(t.dueDate??t.transactionDate)<today)
      return {...row,overdueCount:overdueTransactions.length,overdueTransactions,transactions:open.filter(t=>(t.dueDate??t.transactionDate)>=today).slice(0,3)}
    })
  }

  async create(workspaceId: string, userId: string, input: ScheduleInput) {
    await this.assertMember(workspaceId, userId)
    const amount = new Prisma.Decimal(input.amount)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Amount must be greater than zero')
    const currencyCode = input.currencyCode.toUpperCase()
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new BadRequestException('Currency must be a three-letter code')
    if (!['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'].includes(input.frequency)) throw new BadRequestException('Choose a valid frequency')
    const interval = input.interval ?? 1
    if (!Number.isInteger(interval) || interval < 1 || interval > 24) throw new BadRequestException('Interval must be between 1 and 24')
    const startsAt = new Date(input.startsAt)
    const endsAt = input.endsAt ? new Date(input.endsAt) : null
    if (Number.isNaN(startsAt.getTime()) || (endsAt && Number.isNaN(endsAt.getTime()))) throw new BadRequestException('Schedule dates must be valid')
    if (endsAt && endsAt < startsAt) throw new BadRequestException('End date cannot be before start date')
    if (input.accountId) {
      const account = await this.prisma.account.findFirst({ where: { id: input.accountId, workspaceId, isArchived: false } })
      if (!account) throw new NotFoundException('Account not found in this workspace')
      if (account.currencyCode !== currencyCode) throw new BadRequestException('Schedule currency must match the selected account currency')
    }
    const schedule = await this.prisma.expenseSchedule.create({ data: {
      workspaceId, description: input.description.trim(), amount, currencyCode, accountId: input.accountId || null,
      categoryName: input.categoryName?.trim() || null, frequency: input.frequency, interval, startsAt, endsAt,
      nextDate: startsAt, notes: input.notes?.trim() || null,
    } })
    await this.generateAhead(schedule)
    return this.prisma.expenseSchedule.findUnique({ where: { id: schedule.id }, include: { transactions: { where: { status: 'EXPECTED' }, orderBy: { transactionDate: 'asc' }, take: 3 } } })
  }

  async update(workspaceId: string, userId: string, scheduleId: string, input: Partial<ScheduleInput> & { isActive?: boolean }) {
    await this.assertMember(workspaceId, userId)
    const existing = await this.prisma.expenseSchedule.findFirst({ where: { id: scheduleId, workspaceId } })
    if (!existing) throw new NotFoundException('Expense schedule not found')
    const effectiveAccountId = input.accountId !== undefined ? input.accountId : existing.accountId
    const effectiveCurrency = (input.currencyCode || existing.currencyCode).toUpperCase()
    if (!/^[A-Z]{3}$/.test(effectiveCurrency)) throw new BadRequestException('Currency must be a three-letter code')
    if (input.frequency && !['WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'].includes(input.frequency)) throw new BadRequestException('Choose a valid frequency')
    if (input.interval !== undefined && (!Number.isInteger(input.interval) || input.interval < 1 || input.interval > 24)) throw new BadRequestException('Interval must be between 1 and 24')
    const effectiveStart = input.startsAt ? new Date(input.startsAt) : existing.startsAt
    const effectiveEnd = input.endsAt !== undefined ? (input.endsAt ? new Date(input.endsAt) : null) : existing.endsAt
    if (Number.isNaN(effectiveStart.getTime()) || (effectiveEnd && Number.isNaN(effectiveEnd.getTime()))) throw new BadRequestException('Schedule dates must be valid')
    if (effectiveEnd && effectiveEnd < effectiveStart) throw new BadRequestException('End date cannot be before start date')
    if (effectiveAccountId) {
      const account = await this.prisma.account.findFirst({ where: { id: effectiveAccountId, workspaceId, isArchived: false } })
      if (!account) throw new NotFoundException('Account not found in this workspace')
      if (account.currencyCode !== effectiveCurrency) throw new BadRequestException('Schedule currency must match the selected account currency')
    }
    if (input.description !== undefined && !input.description.trim()) throw new BadRequestException('Description is required')
    const data: Prisma.ExpenseScheduleUpdateInput = {}
    if (input.description !== undefined) data.description = input.description.trim()
    if (input.amount !== undefined) {
      const amount = new Prisma.Decimal(input.amount)
      if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Amount must be greater than zero')
      data.amount = amount
    }
    if (input.currencyCode !== undefined) data.currencyCode = input.currencyCode.toUpperCase()
    if (input.accountId !== undefined) data.accountId = input.accountId || null
    if (input.categoryName !== undefined) data.categoryName = input.categoryName || null
    if (input.frequency !== undefined) data.frequency = input.frequency
    if (input.interval !== undefined) data.interval = input.interval
    if (input.startsAt !== undefined) data.startsAt = new Date(input.startsAt)
    if (input.endsAt !== undefined) data.endsAt = input.endsAt ? new Date(input.endsAt) : null
    if (input.notes !== undefined) data.notes = input.notes || null
    if (input.isActive !== undefined) data.isActive = input.isActive
    const changed = Object.keys(data).some(key => key !== 'isActive')
    const updated = await this.prisma.expenseSchedule.update({ where: { id: scheduleId }, data })
    if (changed) {
      await this.prisma.transaction.deleteMany({ where: { expenseScheduleId: scheduleId, status: 'EXPECTED', payments: { none: {} }, transactionDate: { gte: new Date() } } })
    }
    await this.generateAhead(updated)
    return updated
  }
}
