import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { ForecastService } from './forecast.service'

type AuthRequest = Request & { user: { userId: string } }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/forecast')
export class ForecastController {
  constructor(private readonly forecast: ForecastService) {}

  @Get()
  get(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Query('days') days?: string) {
    const horizon = days === undefined ? 30 : Number(days)
    if (!Number.isInteger(horizon) || ![7, 14, 30, 60, 90].includes(horizon)) throw new BadRequestException('Forecast days must be 7, 14, 30, 60 or 90')
    return this.forecast.get(id, req.user.userId, horizon)
  }
}
