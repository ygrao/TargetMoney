import { Controller, Get, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { SubscriptionsService } from './subscriptions.service'

@Controller('subscriptions')
@UseGuards(JwtAuthGuard)
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get()
  get(@Req() req: Request & { user: { userId: string } }) {
    return this.subscriptions.getForUser(req.user.userId)
  }
}
