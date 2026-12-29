import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ReportsService } from './reports.service'

type AuthRequest = Request & { user: { userId: string } }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('export')
  exportReport(@Param('workspaceId') workspaceId: string, @Req() req: AuthRequest, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.summary(workspaceId, req.user.userId, from, to, true)
  }

  @Get()
  summary(@Param('workspaceId') workspaceId: string, @Req() req: AuthRequest, @Query('from') from?: string, @Query('to') to?: string) {
    if (from && Number.isNaN(Date.parse(from))) throw new BadRequestException('From date must be valid')
    if (to && Number.isNaN(Date.parse(to))) throw new BadRequestException('To date must be valid')
    return this.reports.summary(workspaceId, req.user.userId, from, to)
  }
}
