import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common'
import { GoogleAuthGuard } from './google-auth.guard'
import { JwtService } from '@nestjs/jwt'
import { Request, Response } from 'express'

type AuthRequest = Request & { user: { id: string; email: string; name?: string | null; avatarUrl?: string | null } }

@Controller('auth')
export class AuthController {
  constructor(private readonly jwt: JwtService) {}

  @Get('google')
  @UseGuards(GoogleAuthGuard)
  googleLogin() {}

  @Get('google/callback')
  @UseGuards(AuthGuard('google'))
  googleCallback(@Req() req: AuthRequest, @Res() res: Response) {
    const token = this.jwt.sign({ sub: req.user.id, email: req.user.email })
    const frontend = process.env.FRONTEND_URL ?? 'http://localhost:5173'
    return res.redirect(`${frontend}/auth/callback?token=${encodeURIComponent(token)}`)
  }
}
