import { Injectable, NotFoundException } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

type AccountInput = {
  name: string
  type?: 'BANK' | 'CASH' | 'CREDIT_CARD' | 'SAVINGS' | 'OTHER'
  currencyCode?: string
  openingBalance?: string
  openingDate?: string
  notes?: string
}

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService) {}

  list(workspaceId: string) {
    return this.prisma.account.findMany({
      where: { workspaceId, isArchived: false },
      orderBy: { createdAt: 'asc' },
    })
  }

  create(workspaceId: string, input: AccountInput) {
    return this.prisma.account.create({
      data: {
        workspaceId,
        name: input.name.trim(),
        type: input.type ?? 'BANK',
        currencyCode: (input.currencyCode ?? 'AUD').toUpperCase(),
        openingBalance: input.openingBalance ?? '0',
        openingDate: input.openingDate ? new Date(input.openingDate) : new Date(),
        notes: input.notes?.trim() || null,
      },
    })
  }

  async update(workspaceId: string, accountId: string, input: Partial<AccountInput>) {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, workspaceId, isArchived: false },
    })
    if (!account) throw new NotFoundException('Account not found')
    return this.prisma.account.update({
      where: { id: accountId },
      data: {
        name: input.name?.trim(),
        type: input.type,
        currencyCode: input.currencyCode?.toUpperCase(),
        openingBalance: input.openingBalance,
        openingDate: input.openingDate ? new Date(input.openingDate) : undefined,
        notes: input.notes === undefined ? undefined : (input.notes.trim() || null),
      },
    })
  }

  async archive(workspaceId: string, accountId: string) {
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
