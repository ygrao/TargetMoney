import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CurrencyService } from './currency.service'

type AuthRequest = Request & { user: { userId: string } }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/currency')
export class CurrencyController {
  constructor(private readonly currency: CurrencyService) {}

  @Get('settings')
  settings(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.currency.settings(id, req.user.userId) }

  @Patch('settings')
  updateSettings(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: { defaultCurrency?: string; reportingCurrency?: string; conversionMode?: string }) {
    return this.currency.updateSettings(id, req.user.userId, body)
  }

  @Get('rates')
  rates(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.currency.rates(id, req.user.userId) }

  @Post('rates')
  addRate(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: { baseCurrency?: string; quoteCurrency?: string; rate?: string; effectiveAt?: string; source?: string }) {
    if (!body.baseCurrency || !body.quoteCurrency || !body.rate || !body.effectiveAt) throw new BadRequestException('Base currency, quote currency, rate and effective date are required')
    return this.currency.addRate(id, req.user.userId, body as { baseCurrency: string; quoteCurrency: string; rate: string; effectiveAt: string; source?: string })
  }

  @Delete('rates/:rateId')
  removeRate(@Param('workspaceId') id: string, @Param('rateId') rateId: string, @Req() req: AuthRequest) {
    return this.currency.removeRate(id, req.user.userId, rateId)
  }

  @Get('summary')
  summary(@Param('workspaceId') id: string, @Req() req: AuthRequest) { return this.currency.summary(id, req.user.userId) }
}
