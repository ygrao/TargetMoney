import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { AccountsService } from './accounts.service'

type AuthenticatedRequest = Request & { user: { userId: string } }
type AccountBody = {
  name?: string
  bankName?: string
  type?: 'BANK' | 'CASH' | 'CREDIT_CARD' | 'SAVINGS' | 'OTHER'
  currencyCode?: string
  openingBalance?: string
  openingDate?: string
  notes?: string
}

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  list(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest, @Query('includeArchived') includeArchived?: string) {
    return this.accounts.list(workspaceId, req.user.userId, includeArchived === 'true')
  }

  @Post()
  create(@Param('workspaceId') workspaceId: string, @Body() body: AccountBody, @Req() req: AuthenticatedRequest) {
    this.validate(body, true)
    return this.accounts.create(workspaceId, req.user.userId, body as AccountBody & { name: string })
  }

  @Patch(':accountId')
  update(@Param('workspaceId') workspaceId: string, @Param('accountId') accountId: string, @Body() body: AccountBody, @Req() req: AuthenticatedRequest) {
    this.validate(body, false)
    return this.accounts.update(workspaceId, accountId, req.user.userId, body)
  }

  @Patch(':accountId/archive')
  archive(@Param('workspaceId') workspaceId: string, @Param('accountId') accountId: string, @Req() req: AuthenticatedRequest) {
    return this.accounts.archive(workspaceId, accountId, req.user.userId)
  }

  @Patch(':accountId/restore')
  restore(@Param('workspaceId') workspaceId: string, @Param('accountId') accountId: string, @Req() req: AuthenticatedRequest) {
    return this.accounts.restore(workspaceId, accountId, req.user.userId)
  }

  @Get(':accountId/transactions')
  history(@Param('workspaceId') workspaceId: string, @Param('accountId') accountId: string, @Req() req: AuthenticatedRequest) {
    return this.accounts.history(workspaceId, accountId, req.user.userId)
  }

  private validate(body: AccountBody, creating: boolean) {
    if (creating && !body.name?.trim()) throw new BadRequestException('Account name is required')
    if (body.name !== undefined && !body.name.trim()) throw new BadRequestException('Account name cannot be empty')
    if (body.openingBalance !== undefined && !/^-?\d+(\.\d{1,4})?$/.test(body.openingBalance)) {
      throw new BadRequestException('Opening balance must be a valid amount with up to four decimal places')
    }
    if (body.currencyCode && !/^[A-Za-z]{3}$/.test(body.currencyCode)) {
      throw new BadRequestException('Currency must be a three-letter code')
    }
    if (body.openingDate && Number.isNaN(Date.parse(body.openingDate))) {
      throw new BadRequestException('Opening date must be a valid date')
    }
  }
}
