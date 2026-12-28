import { BadRequestException, Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { LoansService } from './loans.service'

type AuthRequest = Request & { user: { userId: string } }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/loans')
export class LoansController {
  constructor(private readonly loans: LoansService) {}

  @Get()
  list(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.loans.list(id, req.user.userId) }

  @Post()
  create(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: { name?: string; lender?: string; originalAmount?: string; currencyCode?: string; startDate?: string }) {
    if (!body.name?.trim() || !body.originalAmount || !/^\d+(?:\.\d{1,4})?$/.test(body.originalAmount) || !body.currencyCode || !body.startDate) throw new BadRequestException('Name, valid amount, currency and start date are required')
    return this.loans.create(id, req.user.userId, body as { name: string; lender?: string; originalAmount: string; currencyCode: string; startDate: string })
  }

  @Post(':loanId/schedule')
  schedule(@Param('workspaceId') id: string, @Param('loanId') loanId: string, @Req() req: AuthRequest, @Body() body: { amount?: string; dueDate?: string }) {
    if (!body.amount || !/^\d+(?:\.\d{1,4})?$/.test(body.amount) || !body.dueDate) throw new BadRequestException('Valid scheduled amount and due date are required')
    return this.loans.schedule(id, req.user.userId, loanId, body as { amount: string; dueDate: string })
  }

  @Post(':loanId/reconcile/:sourceId')
  reconcile(@Param('workspaceId') id:string,@Param('loanId') loanId:string,@Param('sourceId') sourceId:string,@Req() req:AuthRequest){return this.loans.reconcile(id,req.user.userId,loanId,sourceId)}

  @Post(':loanId/repayments')
  repay(@Param('workspaceId') id: string, @Param('loanId') loanId: string, @Req() req: AuthRequest, @Body() body: { amount?: string; accountId?: string; paidAt?: string; reference?: string; scheduleId?: string }) {
    if (!body.amount || !/^\d+(?:\.\d{1,4})?$/.test(body.amount) || !body.paidAt) throw new BadRequestException('Valid repayment amount and date are required')
    return this.loans.repay(id, req.user.userId, loanId, body as { amount: string; accountId?: string; paidAt: string; reference?: string; scheduleId?: string })
  }
}
