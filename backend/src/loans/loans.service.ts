import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class LoansService {
  constructor(private readonly prisma: PrismaService) {}

  private async member(workspaceId: string, userId: string) {
    const found = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!found) throw new ForbiddenException('You do not have access to this workspace')
  }

  async list(workspaceId: string, userId: string) {
    await this.member(workspaceId, userId)
    const loans = await this.prisma.loan.findMany({
      where: { workspaceId },
      include: { transactions: { include: { payments: true }, orderBy: { transactionDate: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    })
    return loans.map(loan => {
      const repaid = loan.transactions.reduce((sum, transaction) => {
        const paid = transaction.payments.reduce((part, payment) => part.add(payment.amount), new Prisma.Decimal(0))
        return sum.add(transaction.payments.length ? paid : transaction.status === 'COMPLETED' ? transaction.originalAmount : 0)
      }, new Prisma.Decimal(0))
      return { id: loan.id, name: loan.name, lender: loan.lender, originalAmount: loan.originalAmount.toString(), currencyCode: loan.currencyCode, startDate: loan.startDate, status: loan.status, repaidAmount: repaid.toString(), outstandingAmount: Prisma.Decimal.max(new Prisma.Decimal(0), loan.originalAmount.sub(repaid)).toString() }
    })
  }

  async create(workspaceId: string, userId: string, input: { name: string; lender?: string; originalAmount: string; currencyCode: string; startDate: string }) {
    await this.member(workspaceId, userId)
    const amount = new Prisma.Decimal(input.originalAmount)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Loan amount must be greater than zero')
    const currencyCode = input.currencyCode.toUpperCase()
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new BadRequestException('Currency must be a three-letter code')
    const startDate = new Date(input.startDate)
    if (Number.isNaN(startDate.getTime())) throw new BadRequestException('Loan start date must be valid')
    return this.prisma.loan.create({ data: { workspaceId, name: input.name.trim(), lender: input.lender?.trim() || null, originalAmount: amount, currencyCode, startDate } })
  }

  async schedule(workspaceId: string, userId: string, loanId: string, input: { amount: string; dueDate: string }) {
    await this.member(workspaceId, userId)
    const amount = new Prisma.Decimal(input.amount)
    const dueDate = new Date(input.dueDate)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Scheduled repayment must be greater than zero')
    if (Number.isNaN(dueDate.getTime())) throw new BadRequestException('Repayment due date must be valid')
    if (dueDate <= new Date()) throw new BadRequestException('Scheduled repayment date must be in the future')
    const loan = await this.prisma.loan.findFirst({ where: { id: loanId, workspaceId }, include: { transactions: { include: { payments: true } } } })
    if (!loan) throw new NotFoundException('Loan not found')
    if (loan.status !== 'ACTIVE') throw new BadRequestException('This loan is not active')
    const paid = loan.transactions.reduce((sum, tx) => sum.add(tx.payments.reduce((part, payment) => part.add(payment.amount), new Prisma.Decimal(0))), new Prisma.Decimal(0))
    const scheduled = loan.transactions.filter(tx => ['EXPECTED','PARTIAL','OVERDUE'].includes(tx.status)).reduce((sum, tx) => {
      const alreadyPaid = tx.payments.reduce((part, payment) => part.add(payment.amount), new Prisma.Decimal(0))
      return sum.add(Prisma.Decimal.max(new Prisma.Decimal(0), tx.originalAmount.sub(alreadyPaid)))
    }, new Prisma.Decimal(0))
    if (paid.add(scheduled).add(amount).gt(loan.originalAmount)) throw new BadRequestException('Scheduled repayments exceed the outstanding loan balance')
    return this.prisma.transaction.create({ data: {
      workspaceId, loanId, type: 'LOAN_REPAYMENT', status: 'EXPECTED', description: 'Scheduled repayment – ' + loan.name,
      originalAmount: amount, currencyCode: loan.currencyCode, transactionDate: dueDate, dueDate,
    } })
  }

  async repay(workspaceId: string, userId: string, loanId: string, input: { amount: string; accountId?: string; paidAt: string; reference?: string }) {
    await this.member(workspaceId, userId)
    const amount = new Prisma.Decimal(input.amount)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Repayment amount must be greater than zero')
    const paidAt = new Date(input.paidAt)
    if (Number.isNaN(paidAt.getTime())) throw new BadRequestException('Repayment date must be valid')
    return this.prisma.$transaction(async tx => {
      const loan = await tx.loan.findFirst({ where: { id: loanId, workspaceId }, include: { transactions: { include: { payments: true } } } })
      if (!loan) throw new NotFoundException('Loan not found')
      if (loan.status !== 'ACTIVE') throw new BadRequestException('This loan is not active')
      const alreadyPaid = loan.transactions.reduce((sum, item) => sum.add(item.payments.reduce((p, payment) => p.add(payment.amount), new Prisma.Decimal(0))), new Prisma.Decimal(0))
      const outstanding = loan.originalAmount.sub(alreadyPaid)
      if (amount.gt(outstanding)) throw new BadRequestException('Repayment exceeds the outstanding loan balance')
      if (input.accountId) {
        const account = await tx.account.findFirst({ where: { id: input.accountId, workspaceId, isArchived: false } })
        if (!account) throw new NotFoundException('Account not found in this workspace')
        if (account.currencyCode !== loan.currencyCode) throw new BadRequestException('Repayment account currency must match loan currency')
      }
      const transaction = await tx.transaction.create({ data: { workspaceId, accountId: input.accountId || null, loanId, type: 'LOAN_REPAYMENT', status: 'COMPLETED', description: 'Repayment – '+loan.name, originalAmount: amount, currencyCode: loan.currencyCode, transactionDate: paidAt, notes: input.reference?.trim() || null } })
      await tx.transactionPayment.create({ data: { transactionId: transaction.id, accountId: input.accountId || null, amount, currencyCode: loan.currencyCode, paidAt, reference: input.reference?.trim() || null } })
      if (input.accountId) await tx.account.update({ where: { id: input.accountId }, data: { currentBalance: { decrement: amount } } })
      const newRepaid = alreadyPaid.add(amount)
      const fullyRepaid = newRepaid.gte(loan.originalAmount)
      const pendingSchedules = loan.transactions.filter(item => ['EXPECTED','PARTIAL','OVERDUE'].includes(item.status))
      const pendingTotal = pendingSchedules.reduce((sum, item) => {
        const itemPaid = item.payments.reduce((part, payment) => part.add(payment.amount), new Prisma.Decimal(0))
        return sum.add(Prisma.Decimal.max(new Prisma.Decimal(0), item.originalAmount.sub(itemPaid)))
      }, new Prisma.Decimal(0))
      if (fullyRepaid || pendingTotal.gt(loan.originalAmount.sub(newRepaid))) {
        await tx.transaction.updateMany({ where: { loanId, type: 'LOAN_REPAYMENT', status: { in: ['EXPECTED','PARTIAL','OVERDUE'] } }, data: { status: 'CANCELLED' } })
      }
      if (fullyRepaid) await tx.loan.update({ where: { id: loanId }, data: { status: 'PAID_OFF' } })
      return { transaction, repaidAmount: newRepaid.toString(), outstandingAmount: Prisma.Decimal.max(new Prisma.Decimal(0), loan.originalAmount.sub(newRepaid)).toString(), status: fullyRepaid ? 'PAID_OFF' : 'ACTIVE' }
    })
  }
}
