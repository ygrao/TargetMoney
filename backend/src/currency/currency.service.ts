import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class CurrencyService {
  constructor(private readonly prisma: PrismaService) {}

  private async member(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { userId, workspaceId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
  }

  async settings(workspaceId: string, userId: string) {
    await this.member(workspaceId, userId)
    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { defaultCurrency: true, reportingCurrency: true, conversionMode: true } })
    if (!workspace) throw new NotFoundException('Workspace not found')
    return workspace
  }

  async updateSettings(workspaceId: string, userId: string, input: { defaultCurrency?: string; reportingCurrency?: string; conversionMode?: string }) {
    await this.member(workspaceId, userId)
    for (const code of [input.defaultCurrency, input.reportingCurrency]) {
      if (code && !/^[A-Za-z]{3}$/.test(code)) throw new BadRequestException('Currency codes must contain three letters')
    }
    if (input.conversionMode && !['HISTORICAL', 'CURRENT'].includes(input.conversionMode)) throw new BadRequestException('Conversion mode must be HISTORICAL or CURRENT')
    return this.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        defaultCurrency: input.defaultCurrency?.toUpperCase(),
        reportingCurrency: input.reportingCurrency?.toUpperCase(),
        conversionMode: input.conversionMode,
      },
      select: { defaultCurrency: true, reportingCurrency: true, conversionMode: true },
    })
  }

  async addRate(workspaceId: string, userId: string, input: { baseCurrency: string; quoteCurrency: string; rate: string; effectiveAt: string; source?: string }) {
    await this.member(workspaceId, userId)
    const baseCurrency = input.baseCurrency.toUpperCase()
    const quoteCurrency = input.quoteCurrency.toUpperCase()
    const rateNumber = Number(input.rate)
    if (!/^[A-Z]{3}$/.test(baseCurrency) || !/^[A-Z]{3}$/.test(quoteCurrency)) throw new BadRequestException('Currency codes must contain three letters')
    if (baseCurrency === quoteCurrency) throw new BadRequestException('Base and quote currencies must differ')
    if (!Number.isFinite(rateNumber) || rateNumber <= 0) throw new BadRequestException('Exchange rate must be greater than zero')
    const effectiveAt = new Date(input.effectiveAt)
    if (Number.isNaN(effectiveAt.getTime())) throw new BadRequestException('A valid effective date is required')
    return this.prisma.exchangeRate.upsert({
      where: { workspaceId_baseCurrency_quoteCurrency_effectiveAt: { workspaceId, baseCurrency, quoteCurrency, effectiveAt } },
      create: { workspaceId, baseCurrency, quoteCurrency, rate: new Prisma.Decimal(input.rate), effectiveAt, source: input.source?.trim() || 'MANUAL' },
      update: { rate: new Prisma.Decimal(input.rate), source: input.source?.trim() || 'MANUAL' },
    })
  }

  async removeRate(workspaceId: string, userId: string, rateId: string) {
    await this.member(workspaceId, userId)
    const rate = await this.prisma.exchangeRate.findFirst({ where: { id: rateId, workspaceId } })
    if (!rate) throw new NotFoundException('Exchange rate not found')
    await this.prisma.exchangeRate.delete({ where: { id: rateId } })
    return { success: true }
  }

  async rates(workspaceId: string, userId: string) {
    await this.member(workspaceId, userId)
    return this.prisma.exchangeRate.findMany({ where: { workspaceId }, orderBy: { effectiveAt: 'desc' }, take: 200 })
  }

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

  async summary(workspaceId: string, userId: string) {
    await this.member(workspaceId, userId)
    const workspace = await this.prisma.workspace.findUnique({ where: { id: workspaceId } })
    if (!workspace) throw new NotFoundException('Workspace not found')
    const accounts = await this.prisma.account.findMany({
      where: { workspaceId, isArchived: false }, orderBy: { createdAt: 'asc' },
      include: { payments: { include: { transaction: { select: { type: true } } }, orderBy: { paidAt: 'asc' } } },
    })
    const asOf = new Date()
    const converted = await Promise.all(accounts.map(async account => {
      if (account.currencyCode === workspace.reportingCurrency) {
        return { accountId: account.id, name: account.name, currencyCode: account.currencyCode, balance: account.currentBalance.toString(), reportingRate: 1, reportingBalance: Number(account.currentBalance) }
      }
      if (workspace.conversionMode === 'CURRENT') {
        const rate = await this.rate(workspaceId, account.currencyCode, workspace.reportingCurrency, asOf, 'CURRENT')
        return { accountId: account.id, name: account.name, currencyCode: account.currencyCode, balance: account.currentBalance.toString(), reportingRate: rate, reportingBalance: rate === null ? null : Number(account.currentBalance) * rate }
      }
      const openingAmount = Number(account.openingBalance)
      const openingRate = openingAmount === 0 ? 1 : await this.rate(workspaceId, account.currencyCode, workspace.reportingCurrency, account.openingDate, 'HISTORICAL')
      if (openingRate === null) return { accountId: account.id, name: account.name, currencyCode: account.currencyCode, balance: account.currentBalance.toString(), reportingRate: null, reportingBalance: null }
      let reportingBalance = openingAmount * openingRate
      let weightedRateAmount = openingAmount * openingRate
      let convertedAmount = openingAmount
      let missingRate = false
      for (const payment of account.payments) {
        const type = payment.transaction.type
        if (type === 'TRANSFER') continue
        const rate = await this.rate(workspaceId, account.currencyCode, workspace.reportingCurrency, payment.paidAt, 'HISTORICAL')
        if (rate === null) { missingRate = true; break }
        const amount = Number(payment.amount)
        const sign = type === 'INCOME' ? 1 : -1
        reportingBalance += sign * amount * rate
        weightedRateAmount += sign * amount * rate
        convertedAmount += sign * amount
      }
      const effectiveRate = convertedAmount !== 0 ? weightedRateAmount / convertedAmount : openingRate
      return { accountId: account.id, name: account.name, currencyCode: account.currencyCode, balance: account.currentBalance.toString(), reportingRate: missingRate ? null : effectiveRate, reportingBalance: missingRate ? null : reportingBalance }
    }))
    const missingCurrencies = [...new Set(converted.filter(x => x.reportingBalance === null).map(x => x.currencyCode))]
    const total = missingCurrencies.length ? null : converted.reduce((sum, x) => sum + (x.reportingBalance ?? 0), 0)
    return { reportingCurrency: workspace.reportingCurrency, conversionMode: workspace.conversionMode, asOf, total, missingCurrencies, accounts: converted }
  }
}
