import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { TargetPeriod } from '@prisma/client'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { TargetsService } from './targets.service'

type AuthRequest = Request & { user: { userId: string } }
type TargetBody = { name?: string; period?: TargetPeriod; targetAmount?: string; currencyCode?: string; availableDays?: number[]; startsAt?: string; endsAt?: string | null; isActive?: boolean }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/targets')
export class TargetsController {
  constructor(private readonly targets: TargetsService) {}
  @Get()
  list(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.targets.list(id, req.user.userId) }
  @Get('summary')
  summary(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.targets.summary(id, req.user.userId) }
  @Post()
  create(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: TargetBody) { this.validate(body, true); return this.targets.create(id, req.user.userId, body) }
  @Patch(':targetId')
  update(@Param('workspaceId') id: string, @Param('targetId') targetId: string, @Req() req: AuthRequest, @Body() body: TargetBody) { this.validate(body, false); return this.targets.update(id, req.user.userId, targetId, body) }
  private validate(body: TargetBody, creating: boolean) {
    if (creating && (!body.name?.trim() || !body.period || !body.targetAmount || !body.currencyCode || !body.startsAt)) throw new BadRequestException('Name, period, target amount, currency and start date are required')
    if (body.period && !['DAILY','WEEKLY'].includes(body.period)) throw new BadRequestException('Period must be DAILY or WEEKLY')
    if (body.targetAmount !== undefined && (!/^\\d+(?:\\.\\d{1,4})?$/.test(body.targetAmount) || Number(body.targetAmount) <= 0)) throw new BadRequestException('Target amount must be positive')
    if (body.availableDays && (!body.availableDays.length || body.availableDays.some(d => !Number.isInteger(d) || d < 0 || d > 6))) throw new BadRequestException('Select at least one valid workday')
    if (body.startsAt && Number.isNaN(Date.parse(body.startsAt))) throw new BadRequestException('Start date must be valid')
    if (body.endsAt && Number.isNaN(Date.parse(body.endsAt))) throw new BadRequestException('End date must be valid')
  }
}
