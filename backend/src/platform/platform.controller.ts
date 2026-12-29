import { Body, Controller, Get, Param, Patch, Query, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { PlatformService } from './platform.service'

type PlatformRequest = Request & { user: { userId: string } }

@Controller('platform')
@UseGuards(JwtAuthGuard)
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('me')
  me(@Req() req: PlatformRequest) {
    return this.platform.me(req.user.userId)
  }

  @Get('users')
  directory(@Req() req: PlatformRequest, @Query() query: Record<string, unknown>) {
    return this.platform.directory(req.user.userId, query)
  }

  @Get('stats')
  stats(@Req() req: PlatformRequest) {
    return this.platform.stats(req.user.userId)
  }

  @Get('pricing')
  pricing(@Req() req: PlatformRequest) {
    return this.platform.pricing(req.user.userId)
  }

  @Patch('pricing')
  changePricing(@Req() req: PlatformRequest, @Body() body: unknown) {
    return this.platform.changePricing(req.user.userId, body)
  }

  @Get('audit')
  audit(@Req() req: PlatformRequest, @Query() query: Record<string, unknown>) {
    return this.platform.audit(req.user.userId, query)
  }

  @Patch('users/:id/role')
  changeRole(@Req() req: PlatformRequest, @Param('id') id: string, @Body() body: { role?: unknown }) {
    return this.platform.changeRole(req.user.userId, id, body?.role)
  }

  @Patch('users/:id/status')
  changeStatus(@Req() req: PlatformRequest, @Param('id') id: string, @Body() body: { status?: unknown }) {
    return this.platform.changeStatus(req.user.userId, id, body?.status)
  }

  @Patch('users/:id/subscription')
  changeSubscription(@Req() req: PlatformRequest, @Param('id') id: string, @Body() body: { tier?: unknown; grantType?: unknown; expiresAt?: unknown }) {
    return this.platform.changeSubscription(req.user.userId, id, body)
  }
}
