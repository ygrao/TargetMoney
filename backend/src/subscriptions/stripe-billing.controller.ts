import { Body, Controller, Headers, HttpCode, Post, RawBodyRequest, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { StripeBillingService } from './stripe-billing.service'

@Controller('subscriptions')
export class StripeBillingController {
  constructor(private readonly billing: StripeBillingService) {}
  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  checkout(@Req() req: Request & {user:{userId:string}}, @Body() body: unknown) {
    return this.billing.startCheckout(req.user.userId,body)
  }
  @Post('portal')
  @UseGuards(JwtAuthGuard)
  portal(@Req() req: Request & {user:{userId:string}}) {
    return this.billing.portal(req.user.userId)
  }
  @Post('stripe/webhook')
  @HttpCode(200)
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    return this.billing.webhook(req.rawBody,signature)
  }
}
