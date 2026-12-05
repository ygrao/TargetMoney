import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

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

  async list(workspaceId: string, userId: string) {
    await this.assertMember(workspaceId, userId)
    return this.prisma.account.findMany({
      where: { workspaceId, isArchived: false },
      orderBy: { createdAt: 'asc' },
    })
  }

  async create(workspaceId: string, userId: string, input: AccountInput) {
    await this.assertMember(workspaceId, userId)
    return this.prisma.account.create({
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
}
