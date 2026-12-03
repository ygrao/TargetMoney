import { BadRequestException, Body, Controller, Get, Param, Patch, Post } from '@nestjs/common'
import { AccountsService } from './accounts.service'

@Controller('workspaces/:workspaceId/accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  list(@Param('workspaceId') workspaceId: string) {
    return this.accounts.list(workspaceId)
  }

  @Post()
  create(
    @Param('workspaceId') workspaceId: string,
    @Body() body: {
      name?: string
      type?: 'BANK' | 'CASH' | 'CREDIT_CARD' | 'SAVINGS' | 'OTHER'
      currencyCode?: string
      openingBalance?: string
      openingDate?: string
      notes?: string
    },
  ) {
    if (!body.name?.trim()) throw new BadRequestException('Account name is required')
    if (body.openingBalance !== undefined && !/^-?\d+(\.\d{1,4})?$/.test(body.openingBalance)) {
      throw new BadRequestException('Opening balance must be a valid amount with up to four decimal places')
    }
    if (body.currencyCode && !/^[A-Za-z]{3}$/.test(body.currencyCode)) {
      throw new BadRequestException('Currency must be a three-letter code')
    }
    if (body.openingDate && Number.isNaN(Date.parse(body.openingDate))) {
      throw new BadRequestException('Opening date must be a valid date')
    }
    return this.accounts.create(workspaceId, body as { name: string; type?: 'BANK' | 'CASH' | 'CREDIT_CARD' | 'SAVINGS' | 'OTHER'; currencyCode?: string; openingBalance?: string; openingDate?: string; notes?: string })
  }

  @Patch(':accountId')
  update(
    @Param('workspaceId') workspaceId: string,
    @Param('accountId') accountId: string,
    @Body() body: {
      name?: string
      type?: 'BANK' | 'CASH' | 'CREDIT_CARD' | 'SAVINGS' | 'OTHER'
      currencyCode?: string
      openingBalance?: string
      openingDate?: string
      notes?: string
    },
  ) {
    if (body.name !== undefined && !body.name.trim()) throw new BadRequestException('Account name cannot be empty')
    if (body.openingBalance !== undefined && !/^-?\\d+(\\.\\d{1,4})?$/.test(body.openingBalance)) {
      throw new BadRequestException('Opening balance must be a valid amount with up to four decimal places')
    }
    if (body.currencyCode && !/^[A-Za-z]{3}$/.test(body.currencyCode)) {
      throw new BadRequestException('Currency must be a three-letter code')
    }
    if (body.openingDate && Number.isNaN(Date.parse(body.openingDate))) {
      throw new BadRequestException('Opening date must be a valid date')
    }
    return this.accounts.update(workspaceId, accountId, body)
  }

  @Patch(':accountId/archive')
  archive(@Param('workspaceId') workspaceId: string, @Param('accountId') accountId: string) {
    return this.accounts.archive(workspaceId, accountId)
  }
}
