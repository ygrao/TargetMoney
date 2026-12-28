import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { TasksService } from './tasks.service'

type AuthRequest = Request & { user: { userId: string } }
type TaskBody = { clientName?: string; title?: string; taskDate?: string; expectedWages?: string; actualWages?: string; expectedHours?: string; actualHours?: string; payRateId?: string; appliedPayRate?: string; payType?: 'HOURLY'|'DAILY'|'PER_JOB'|'PER_KILOMETRE'; workQuantity?: string; kilometres?: string; kilometreRate?: string; reimbursement?: string; status?: 'PLANNED'|'COMPLETED'|'CANCELLED'; notes?: string; receiptDate?:string; receiptConfirmed?:boolean; linkIncome?:boolean }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(@Param('workspaceId') workspaceId: string, @Req() req: AuthRequest, @Query('from') from?: string, @Query('to') to?: string) {
    if (from && Number.isNaN(Date.parse(from))) throw new BadRequestException('From date must be valid')
    if (to && Number.isNaN(Date.parse(to))) throw new BadRequestException('To date must be valid')
    return this.tasks.list(workspaceId, req.user.userId, from, to)
  }

  @Post()
  create(@Param('workspaceId') workspaceId: string, @Req() req: AuthRequest, @Body() body: TaskBody) {
    this.validate(body, true)
    return this.tasks.create(workspaceId, req.user.userId, body)
  }

  @Patch(':taskId')
  update(@Param('workspaceId') workspaceId: string, @Param('taskId') taskId: string, @Req() req: AuthRequest, @Body() body: TaskBody) {
    this.validate(body, false)
    return this.tasks.update(workspaceId, req.user.userId, taskId, body)
  }

  private validate(body: TaskBody, creating: boolean) {
    if (creating && (!body.title?.trim() || !body.taskDate)) throw new BadRequestException('Task title and date are required')
    if(body.receiptDate && Number.isNaN(Date.parse(body.receiptDate))) throw new BadRequestException('Receipt date must be valid')
    if (body.taskDate && Number.isNaN(Date.parse(body.taskDate))) throw new BadRequestException('Task date must be valid')
    for (const key of ['expectedWages','actualWages','expectedHours','actualHours','appliedPayRate','workQuantity','kilometres','kilometreRate','reimbursement'] as const) {
      const value = body[key]
      if (value !== undefined && value !== '' && (!/^\d+(?:\.\d{1,4})?$/.test(value) || Number(value) < 0)) throw new BadRequestException(key + ' must be zero or a positive amount')
    }
    if (body.payType && !['HOURLY','DAILY','PER_JOB','PER_KILOMETRE'].includes(body.payType)) throw new BadRequestException('Invalid pay type')
    if (body.status && !['PLANNED','COMPLETED','CANCELLED'].includes(body.status)) throw new BadRequestException('Invalid task status')
  }
}
