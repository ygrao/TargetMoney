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
  notes?: string
}

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({
      where: { userId_workspaceId: { userId, workspaceId } },
    })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
  }

  async list(workspaceId: string, userId: string, type?: 'INCOME' | 'EXPENSE') {
    await this.assertMember(workspaceId, userId)
    const rows = await this.prisma.transaction.findMany({
      where: { workspaceId, ...(type ? { type } : {}) },
      include: { account: { select: { id: true, name: true, currencyCode: true } } },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
    })
    return rows.map(({ categoryName, ...row }) => ({ ...row, category: categoryName }))
  }

  async create(workspaceId: string, userId: string, input: TransactionInput) {
    await this.assertMember(workspaceId, userId)
    if (!Number.isFinite(Number(input.amount)) || Number(input.amount) <= 0) {
      throw new BadRequestException('Amount must be greater than zero')
    }
    const currencyCode = (input.currency ?? 'AUD').toUpperCase()
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new BadRequestException('Currency must be a three-letter code')
    if (input.accountId) {
      const account = await this.prisma.account.findFirst({
        where: { id: input.accountId, workspaceId, isArchived: false },
      })
      if (!account) throw new NotFoundException('Account not found in this workspace')
      if (account.currencyCode !== currencyCode) {
        throw new BadRequestException('Transaction currency must match the selected account currency')
      }
    }
    const status = input.status ?? 'COMPLETED'
    return this.prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.create({
        data: {
          workspaceId,
          accountId: input.accountId || null,
          type: input.type,
          status,
          description: input.description.trim(),
          categoryName: input.category?.trim() || null,
          originalAmount: new Prisma.Decimal(input.amount),
          currencyCode,
          transactionDate: new Date(input.transactionDate),
          dueDate: input.dueDate ? new Date(input.dueDate) : null,
          isReimbursable: input.isReimbursable ?? false,
          notes: input.notes?.trim() || null,
        },
      })
      if (input.accountId && status === 'COMPLETED') {
        const delta = new Prisma.Decimal(input.amount).mul(input.type === 'INCOME' ? 1 : -1)
        await tx.account.update({
          where: { id: input.accountId },
          data: { currentBalance: { increment: delta } },
        })
      }
      return { ...transaction, category: transaction.categoryName }
    })
  }
}
