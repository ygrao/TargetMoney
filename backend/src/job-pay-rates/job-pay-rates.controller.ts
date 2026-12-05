import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { JobPayRatesService } from './job-pay-rates.service'

type AuthRequest = Request & { user: { userId: string } }
type RateBody = { clientName?: string; jobTitle?: string; payType?: 'HOURLY'|'DAILY'|'PER_JOB'|'PER_KILOMETRE'; rate?: string; currencyCode?: string; notes?: string; isActive?: boolean }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/pay-rates')
export class JobPayRatesController {
  constructor(private readonly rates: JobPayRatesService) {}
  @Get()
  list(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.rates.list(id, req.user.userId) }
  @Post()
  create(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: RateBody) {
    this.validate(body, true)
    return this.rates.create(id, req.user.userId, body)
  }
  @Patch(':rateId')
  update(@Param('workspaceId') id: string, @Param('rateId') rateId: string, @Req() req: AuthRequest, @Body() body: RateBody) {
    this.validate(body, false)
    return this.rates.update(id, rateId, req.user.userId, body)
  }
  private validate(body: RateBody, creating: boolean) {
    if (creating && (!body.clientName?.trim() || !body.jobTitle?.trim() || !body.rate || !body.payType)) throw new BadRequestException('Client, job title, pay type and rate are required')
    if (body.rate !== undefined && (!/^\d+(?:\.\d{1,4})?$/.test(body.rate) || Number(body.rate) <= 0)) throw new BadRequestException('Rate must be greater than zero')
    if (body.payType && !['HOURLY','DAILY','PER_JOB','PER_KILOMETRE'].includes(body.payType)) throw new BadRequestException('Invalid pay type')
    if (body.currencyCode && !/^[A-Z]{3}$/.test(body.currencyCode)) throw new BadRequestException('Currency must be a 3-letter code')
  }
}
