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
  directory(@Req() req: PlatformRequest, @Query('page') page?: string) {
    return this.platform.directory(req.user.userId, page)
  }

  @Patch('users/:id/role')
  changeRole(@Req() req: PlatformRequest, @Param('id') id: string, @Body() body: { role?: unknown }) {
    return this.platform.changeRole(req.user.userId, id, body?.role)
  }
}
