import { Controller, Get, Post, Req, Res, UseGuards, UnauthorizedException } from '@nestjs/common'
import { GoogleAuthGuard } from './google-auth.guard'
import { AuthGuard } from '@nestjs/passport'
import { JwtService } from '@nestjs/jwt'
import { Request, Response } from 'express'

type AuthRequest = Request & { user: { id: string; userId?: string; email: string; name?: string | null; avatarUrl?: string | null } }

@Controller('auth')
export class AuthController {
  constructor(private readonly jwt: JwtService) {}

  @Get('google')
  @UseGuards(GoogleAuthGuard)
  googleLogin() {}

  @Get('google/callback')
  @UseGuards(GoogleAuthGuard)
  googleCallback(@Req() req: AuthRequest, @Res() res: Response) {
    const token = this.jwt.sign({ sub: req.user.id, email: req.user.email })
    res.cookie('tm_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api',
      maxAge: 60 * 60 * 1000,
    })
    const frontend = process.env.FRONTEND_URL ?? 'http://localhost:5173'
    return res.redirect(`${frontend}/auth/callback`)
  }

  @Get('session')
  @UseGuards(AuthGuard('jwt'))
  session(@Req() req: AuthRequest) {
    return { authenticated: true, user: { id: req.user.userId ?? req.user.id, email: req.user.email } }
  }

  @Post('logout')
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('tm_session', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api',
    })
    return { success: true }
  }
}
