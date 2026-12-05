import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { BudgetsService } from './budgets.service'

type AuthRequest = Request & { user: { userId: string } }
type BudgetBody = { name?: string; amount?: string; currencyCode?: string; categoryName?: string | null; periodStart?: string; periodEnd?: string; isActive?: boolean }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/budgets')
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}
  @Get()
  list(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.budgets.list(id, req.user.userId) }
  @Post()
  create(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: BudgetBody) {
    this.validate(body, true)
    return this.budgets.create(id, req.user.userId, body)
  }
  @Patch(':budgetId')
  update(@Param('workspaceId') id: string, @Param('budgetId') budgetId: string, @Req() req: AuthRequest, @Body() body: BudgetBody) {
    this.validate(body, false)
    return this.budgets.update(id, budgetId, req.user.userId, body)
  }
  private validate(body: BudgetBody, creating: boolean) {
    if (creating && (!body.name?.trim() || !body.amount || !body.currencyCode || !body.periodStart || !body.periodEnd)) throw new BadRequestException('Name, amount, currency and budget dates are required')
    if (body.amount !== undefined && (!/^\\d+(?:\\.\\d{1,4})?$/.test(body.amount) || Number(body.amount) <= 0)) throw new BadRequestException('Budget amount must be positive')
    if (body.currencyCode !== undefined && !/^[A-Z]{3}$/.test(body.currencyCode.toUpperCase())) throw new BadRequestException('Currency must be a 3-letter code')
    if (body.periodStart && Number.isNaN(Date.parse(body.periodStart))) throw new BadRequestException('Start date must be valid')
    if (body.periodEnd && Number.isNaN(Date.parse(body.periodEnd))) throw new BadRequestException('End date must be valid')
    if (body.periodStart && body.periodEnd && new Date(body.periodStart) > new Date(body.periodEnd)) throw new BadRequestException('End date must be on or after start date')
  }
}