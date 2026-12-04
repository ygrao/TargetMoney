import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ExpenseSchedulesService } from './expense-schedules.service'

type AuthRequest = Request & { user: { userId: string } }
type ScheduleBody = {
  description?: string; amount?: string; currencyCode?: string; accountId?: string; categoryName?: string
  frequency?: 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY'; interval?: number
  startsAt?: string; endsAt?: string; notes?: string; isActive?: boolean
}

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/expense-schedules')
export class ExpenseSchedulesController {
  constructor(private readonly schedules: ExpenseSchedulesService) {}

  @Get()
  list(@Param('workspaceId') id: string, @Req() req: AuthRequest) {
    return this.schedules.list(id, req.user.userId)
  }

  @Post()
  create(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: ScheduleBody) {
    if (!body.description?.trim() || !body.amount || !body.currencyCode || !body.frequency || !body.startsAt) throw new BadRequestException('Description, amount, currency, frequency and start date are required')
    return this.schedules.create(id, req.user.userId, body as {
      description: string; amount: string; currencyCode: string; frequency: 'WEEKLY'|'FORTNIGHTLY'|'MONTHLY'|'QUARTERLY'|'YEARLY'; startsAt: string
      accountId?: string; categoryName?: string; interval?: number; endsAt?: string; notes?: string
    })
  }

  @Patch(':scheduleId')
  update(@Param('workspaceId') id: string, @Param('scheduleId') scheduleId: string, @Req() req: AuthRequest, @Body() body: ScheduleBody) {
    return this.schedules.update(id, req.user.userId, scheduleId, body)
  }
}
