import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type TransactionInput = {
  type: 'INCOME' | 'EXPENSE'
  status?: 'EXPECTED' | 'PARTIAL' | 'COMPLETED' | 'OVERDUE' | 'CANCELLED'
  description: string
  category?: string
  amount: string
  currency?: string
  accountId?: string
  transactionDate: string
  dueDate?: string
  isReimbursable?: boolean
  isConfirmed?: boolean
  notes?: string
}
type PaymentInput = { amount: string; accountId?: string; paidAt?: string; reference?: string }

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { userId, workspaceId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
  }

  async list(workspaceId: string, userId: string, type?: 'INCOME' | 'EXPENSE') {
    await this.assertMember(workspaceId, userId)
    const rows = await this.prisma.transaction.findMany({
      where: { workspaceId, ...(type ? { type } : {}) },
      include: { account: { select: { id: true, name: true, currencyCode: true } }, payments: { orderBy: { paidAt: 'asc' }, include: { account: { select: { id: true, name: true } } } } },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
    })
    return rows.map(({ categoryName, payments, originalAmount, status, ...row }) => {
      const paid = payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))
      const effectivePaid = payments.length ? paid : status === 'COMPLETED' ? originalAmount : new Prisma.Decimal(0)
      return { ...row, originalAmount, status, category: categoryName, payments, paidAmount: effectivePaid.toString(), remainingAmount: Prisma.Decimal.max(new Prisma.Decimal(0), originalAmount.sub(effectivePaid)).toString() }
    })
  }

  async create(workspaceId: string, userId: string, input: TransactionInput) {
    await this.assertMember(workspaceId, userId)
    if (!Number.isFinite(Number(input.amount)) || Number(input.amount) <= 0) throw new BadRequestException('Amount must be greater than zero')
    const currencyCode = (input.currency ?? 'AUD').toUpperCase()
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new BadRequestException('Currency must be a three-letter code')
    if (input.accountId) {
      const account = await this.prisma.account.findFirst({ where: { id: input.accountId, workspaceId, isArchived: false } })
      if (!account) throw new NotFoundException('Account not found in this workspace')
      if (account.currencyCode !== currencyCode) throw new BadRequestException('Transaction currency must match the selected account currency')
    }
    const status = input.status ?? 'COMPLETED'
    if (!['EXPECTED', 'COMPLETED', 'OVERDUE', 'CANCELLED'].includes(status)) throw new BadRequestException('Create an expected transaction, then record instalments to mark it partial')
    return this.prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.create({
        data: {
          workspaceId, accountId: input.accountId || null, type: input.type, status,
          description: input.description.trim(), categoryName: input.category?.trim() || null,
          originalAmount: new Prisma.Decimal(input.amount), currencyCode,
          transactionDate: new Date(input.transactionDate), dueDate: input.dueDate ? new Date(input.dueDate) : null,
          isReimbursable: input.isReimbursable ?? false, isConfirmed: input.type === 'INCOME' ? input.isConfirmed ?? false : false, notes: input.notes?.trim() || null,
        },
      })
      if (input.accountId && status === 'COMPLETED') {
        await tx.transactionPayment.create({ data: { transactionId: transaction.id, accountId: input.accountId, amount: new Prisma.Decimal(input.amount), currencyCode, paidAt: new Date(input.transactionDate) } })
        const delta = new Prisma.Decimal(input.amount).mul(input.type === 'INCOME' ? 1 : -1)
        await tx.account.update({ where: { id: input.accountId }, data: { currentBalance: { increment: delta } } })
      }
      return { ...transaction, category: transaction.categoryName, paidAmount: status === 'COMPLETED' ? input.amount : '0', remainingAmount: status === 'COMPLETED' ? '0' : input.amount }
    })
  }

  async addPayment(workspaceId: string, userId: string, transactionId: string, input: PaymentInput) {
    await this.assertMember(workspaceId, userId)
    const amount = new Prisma.Decimal(input.amount)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Payment amount must be greater than zero')
    return this.prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.findFirst({ where: { id: transactionId, workspaceId }, include: { payments: true } })
      if (!transaction) throw new NotFoundException('Transaction not found')
      if (transaction.type !== 'INCOME' && transaction.type !== 'EXPENSE') throw new BadRequestException('Instalments are supported for income and expenses')
      if (transaction.status === 'CANCELLED') throw new BadRequestException('Cancelled transactions cannot receive payments')
      const paid = transaction.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0))
      const effectivePaid = transaction.payments.length ? paid : transaction.status === 'COMPLETED' ? transaction.originalAmount : paid
      const remaining = transaction.originalAmount.sub(effectivePaid)
      if (amount.gt(remaining)) throw new BadRequestException('Payment exceeds the remaining amount')
      let accountId = input.accountId || transaction.accountId || undefined
      if (accountId) {
        const account = await tx.account.findFirst({ where: { id: accountId, workspaceId, isArchived: false } })
        if (!account) throw new NotFoundException('Account not found in this workspace')
        if (account.currencyCode !== transaction.currencyCode) throw new BadRequestException('Payment account currency must match transaction currency')
      }
      const paidAt = input.paidAt ? new Date(input.paidAt) : new Date()
      if (Number.isNaN(paidAt.getTime())) throw new BadRequestException('Payment date must be valid')
      const payment = await tx.transactionPayment.create({ data: { transactionId, accountId: accountId || null, amount, currencyCode: transaction.currencyCode, paidAt, reference: input.reference?.trim() || null } })
      if (accountId) {
        const delta = amount.mul(transaction.type === 'INCOME' ? 1 : -1)
        await tx.account.update({ where: { id: accountId }, data: { currentBalance: { increment: delta } } })
      }
      const newPaid = effectivePaid.add(amount)
      const newStatus = newPaid.gte(transaction.originalAmount) ? 'COMPLETED' : 'PARTIAL'
      await tx.transaction.update({ where: { id: transactionId }, data: { status: newStatus } })
      return { payment, paidAmount: newPaid.toString(), remainingAmount: transaction.originalAmount.sub(newPaid).toString(), status: newStatus }
    })
  }
}
