import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { TransactionsService } from './transactions.service'

type AuthRequest = Request & { user: { userId: string } }
type BodyInput = { type?: 'INCOME'|'EXPENSE'; status?: 'EXPECTED'|'PARTIAL'|'COMPLETED'|'OVERDUE'|'CANCELLED'; description?: string; category?: string; amount?: string; currency?: string; accountId?: string; transactionDate?: string; dueDate?: string; isReimbursable?: boolean; isConfirmed?: boolean; notes?: string }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  list(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Query('type') type?: 'INCOME'|'EXPENSE') {
    if (type && type !== 'INCOME' && type !== 'EXPENSE') throw new BadRequestException('Type must be INCOME or EXPENSE')
    return this.transactions.list(id, req.user.userId, type)
  }

  @Post()
  create(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: BodyInput) {
    if (body.type !== 'INCOME' && body.type !== 'EXPENSE') throw new BadRequestException('Type must be INCOME or EXPENSE')
    if (!body.description?.trim()) throw new BadRequestException('Description is required')
    if (!body.amount || !/^\\d+(?:\\.\\d{1,4})?$/.test(body.amount)) throw new BadRequestException('Enter a valid positive amount')
    if (!body.transactionDate || Number.isNaN(Date.parse(body.transactionDate))) throw new BadRequestException('A valid transaction date is required')
    if (body.dueDate && Number.isNaN(Date.parse(body.dueDate))) throw new BadRequestException('Due date must be valid')
    if (body.currency && !/^[A-Za-z]{3}$/.test(body.currency)) throw new BadRequestException('Currency must be a three-letter code')
    return this.transactions.create(id, req.user.userId, body as { type:'INCOME'|'EXPENSE';description:string;amount:string;transactionDate:string;status?:'EXPECTED'|'PARTIAL'|'COMPLETED'|'OVERDUE'|'CANCELLED';category?:string;currency?:string;accountId?:string;dueDate?:string;isReimbursable?:boolean;isConfirmed?:boolean;notes?:string })
  }

  @Post(':transactionId/payments')
  addPayment(@Param('workspaceId') id: string, @Param('transactionId') transactionId: string, @Req() req: AuthRequest, @Body() body: { amount?: string; accountId?: string; paidAt?: string; reference?: string }) {
    if (!body.amount || !/^\\d+(?:\\.\\d{1,4})?$/.test(body.amount)) throw new BadRequestException('Enter a valid payment amount')
    if (body.paidAt && Number.isNaN(Date.parse(body.paidAt))) throw new BadRequestException('Payment date must be valid')
    return this.transactions.addPayment(id, req.user.userId, transactionId, body as { amount: string; accountId?: string; paidAt?: string; reference?: string })
  }
}
