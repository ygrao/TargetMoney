import { Body, Controller, Get, Post, Req, Res, UseGuards, UseFilters, UnauthorizedException } from '@nestjs/common'
import { GoogleAuthGuard, googleConfigured } from './google-auth.guard'
import { GoogleAuthFilter } from './google-auth.filter'
import { AuthGuard } from '@nestjs/passport'
import { JwtService } from '@nestjs/jwt'
import { Request, Response } from 'express'
import { PrismaService } from '../prisma/prisma.service'

type AuthRequest = Request & { user: { id: string; userId?: string; email: string; name?: string | null; avatarUrl?: string | null } }

@Controller('auth')
export class AuthController {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  @Get('options')
  options() { return { googleAvailable: googleConfigured(), demoAvailable: Boolean(process.env.TEST_LOGIN_PASSWORD) } }

  @Get('google')
  @UseFilters(GoogleAuthFilter)
  @UseGuards(GoogleAuthGuard)
  googleLogin() {}

  @Get('google/callback')
  @UseFilters(GoogleAuthFilter)
  @UseGuards(GoogleAuthGuard)
  googleCallback(@Req() req: AuthRequest, @Res() res: Response) {
    const token = this.jwt.sign({ sub: req.user.id, email: req.user.email })
    res.cookie('tm_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/api',
      maxAge: 8 * 60 * 60 * 1000,
    })
    const frontend = process.env.FRONTEND_URL ?? 'http://localhost:5173'
    return res.redirect(`${frontend}/auth/callback`)
  }

  @Post('test-login')
  async testLogin(
    @Body() body: { password?: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    const configuredPassword = process.env.TEST_LOGIN_PASSWORD
    if (!configuredPassword || !body?.password || body.password !== configuredPassword) {
      throw new UnauthorizedException('Demo login is not configured or the password is incorrect')
    }

    const email = 'demo@targetmoney.test'
    const user = await this.prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, name: 'TargetMoney Demo' },
    })

    const workspace = await this.prisma.workspace.findFirst({
      where: { members: { some: { userId: user.id } } },
    })
    if (!workspace) {
      await this.prisma.workspace.create({
        data: {
          name: 'Demo Personal',
          type: 'PERSONAL',
          defaultCurrency: 'AUD',
          reportingCurrency: 'AUD',
          members: { create: { userId: user.id, role: 'OWNER' } },
        },
      })
    }

    const token = this.jwt.sign({ sub: user.id, email: user.email })
    res.cookie('tm_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/api',
      maxAge: 8 * 60 * 60 * 1000,
    })
    return { authenticated: true, user: { id: user.id, email } }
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
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/api',
    })
    return { success: true }
  }
}
