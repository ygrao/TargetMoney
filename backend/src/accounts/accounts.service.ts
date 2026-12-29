import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { buildAccountLedger } from './account-ledger'
import { PrismaService } from '../prisma/prisma.service'
import { requireWorkspaceAccess, WorkspaceDb } from '../workspaces/workspace-access'
import { ownedActiveAccounts } from '../subscriptions/plans'

type AccountInput = {
  name: string
  bankName?: string
  type?: 'BANK' | 'CASH' | 'CREDIT_CARD' | 'SAVINGS' | 'OTHER'
  currencyCode?: string
  openingBalance?: string
  openingDate?: string
  notes?: string
}

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(workspaceId: string, userId: string) {
    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { userId, workspaceId } },
    })
    if (!membership) throw new ForbiddenException('You do not have access to this workspace')
  }

  async list(workspaceId: string, userId: string, includeArchived = false) {
    await this.assertMember(workspaceId, userId)
    return this.prisma.account.findMany({
      where: { workspaceId, ...(includeArchived ? {} : { isArchived: false }) },
      orderBy: { createdAt: 'asc' },
    })
  }

  private async enforceAccountLimit(tx: WorkspaceDb, workspaceId: string, userId: string) {
    const access = await requireWorkspaceAccess(tx, workspaceId, userId)
    if (!access.canEdit) throw new ForbiddenException('This workspace is read-only for your role')
    const limit = access.finance.activeAccounts
    if (limit !== null) {
      // A Free workspace cannot have shared users; count the owner's active
      // accounts across all owned workspaces (including grandfathered ones).
      const count = await tx.account.count({ where: ownedActiveAccounts(userId) })
      if (count >= limit) throw new ForbiddenException({ code: 'PLAN_LIMIT', message: 'The Free plan allows three active accounts. Archive an account or upgrade to Premium or Pro.' })
    }
    return access
  }

  private async accountMutation<T>(action: (tx: WorkspaceDb) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(action, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException('Accounts changed. Refresh and try again.')
      throw error
    }
  }

  async create(workspaceId: string, userId: string, input: AccountInput) {
    return this.accountMutation(async tx => {
      await this.enforceAccountLimit(tx, workspaceId, userId)
      return tx.account.create({
        data: {
          workspaceId,
          name: input.name.trim(),
          bankName: input.bankName?.trim() || null,
          type: input.type ?? 'BANK',
          currencyCode: (input.currencyCode ?? 'AUD').toUpperCase(),
          openingBalance: input.openingBalance ?? '0',
          currentBalance: input.openingBalance ?? '0',
          openingDate: input.openingDate ? new Date(input.openingDate) : new Date(),
          notes: input.notes?.trim() || null,
        },
      })
    })
  }

  async update(workspaceId: string, accountId: string, userId: string, input: Partial<AccountInput>) {
    await this.assertMember(workspaceId, userId)
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, workspaceId, isArchived: false },
    })
    if (!account) throw new NotFoundException('Account not found')
    return this.prisma.account.update({
      where: { id: accountId },
      data: {
        name: input.name?.trim(),
        bankName: input.bankName === undefined ? undefined : (input.bankName.trim() || null),
        type: input.type,
        currencyCode: input.currencyCode?.toUpperCase(),
        openingBalance: input.openingBalance,
        currentBalance: input.openingBalance === undefined ? undefined : { increment: new Prisma.Decimal(input.openingBalance).sub(account.openingBalance) },
        openingDate: input.openingDate ? new Date(input.openingDate) : undefined,
        notes: input.notes === undefined ? undefined : (input.notes.trim() || null),
      },
    })
  }

  async archive(workspaceId: string, accountId: string, userId: string) {
    await this.assertMember(workspaceId, userId)
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, workspaceId, isArchived: false },
    })
    if (!account) throw new NotFoundException('Account not found')
    return this.prisma.account.update({
      where: { id: accountId },
      data: { isArchived: true },
    })
  }

  async restore(workspaceId: string, accountId: string, userId: string) {
    return this.accountMutation(async tx => {
      const access = await requireWorkspaceAccess(tx, workspaceId, userId)
      if (!access.canEdit) throw new ForbiddenException('This workspace is read-only for your role')
      const account = await tx.account.findFirst({ where: { id: accountId, workspaceId } })
      if (!account) throw new NotFoundException('Account not found')
      if (!account.isArchived) return account
      await this.enforceAccountLimit(tx, workspaceId, userId)
      return tx.account.update({ where: { id: accountId }, data: { isArchived: false } })
    })
  }

  async history(workspaceId: string, accountId: string, userId: string) {
    await this.assertMember(workspaceId, userId)
    const account = await this.prisma.account.findFirst({ where: { id: accountId, workspaceId } })
    if (!account) throw new NotFoundException('Account not found')
    const rows = await this.prisma.transaction.findMany({
      where: { workspaceId, OR: [{ accountId }, { destinationAccountId: accountId }, { payments: { some: { accountId } } }] },
      include: { payments: true },
    })
    return buildAccountLedger(account, rows)
  }
}
