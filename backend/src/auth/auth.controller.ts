import { Body, Controller, Get, Post, Req, Res, UseGuards, UseFilters, UnauthorizedException } from '@nestjs/common'
import { GoogleAuthGuard, googleConfigured } from './google-auth.guard'
import { GoogleAuthFilter } from './google-auth.filter'
import { AuthGuard } from '@nestjs/passport'
import { JwtService } from '@nestjs/jwt'
import { Request, Response } from 'express'
import { PrismaService } from '../prisma/prisma.service'
import { PasswordService } from './password.service'
import { authMailConfigured } from './auth-mail.service'

type AuthRequest = Request & { user: { id: string; userId?: string; email: string; name?: string | null; avatarUrl?: string | null; sessionVersion?: number } }

@Controller('auth')
export class AuthController {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService, private readonly passwords: PasswordService) {}

  // Record only successful sign-ins. Match the credential epoch and active status
  // again before issuing a cookie, so a racing suspension or reset cannot revive it.
  private async recordLogin(userId: string, version: number) {
    const result = await this.prisma.user.updateMany({
      where: { id: userId, accountStatus: 'ACTIVE', sessionVersion: version },
      data: { lastLoginAt: new Date() },
    })
    if (result.count !== 1) throw new UnauthorizedException('Sign-in could not be completed. Contact support.')
  }

  @Get('options')
  options() { return { googleAvailable: googleConfigured(), demoAvailable: Boolean(process.env.TEST_LOGIN_PASSWORD), emailAvailable: authMailConfigured() } }

  @Get('google')
  @UseFilters(GoogleAuthFilter)
  @UseGuards(GoogleAuthGuard)
  googleLogin() {}

  @Get('google/callback')
  @UseFilters(GoogleAuthFilter)
  @UseGuards(GoogleAuthGuard)
  async googleCallback(@Req() req: AuthRequest, @Res() res: Response) {
    await this.recordLogin(req.user.id, req.user.sessionVersion ?? 0)
    const token = this.jwt.sign({ sub: req.user.id, email: req.user.email, version: req.user.sessionVersion ?? 0 })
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

    await this.recordLogin(user.id, user.sessionVersion)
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

    const token = this.jwt.sign({ sub: user.id, email: user.email, version: user.sessionVersion })
    res.cookie('tm_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/api',
      maxAge: 8 * 60 * 60 * 1000,
    })
    return { authenticated: true, user: { id: user.id, email } }
  }

  @Post('password/login')
  async passwordLogin(@Body() body: { email?: unknown; password?: unknown }, @Res({ passthrough: true }) res: Response) {
    const user = await this.passwords.login(body)
    await this.recordLogin(user.id, user.sessionVersion)
    const token = this.jwt.sign({ sub: user.id, email: user.email, version: user.sessionVersion })
    res.cookie('tm_session', token, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/api', maxAge: 8 * 60 * 60 * 1000,
    })
    return { authenticated: true, user: { id: user.id, email: user.email } }
  }

  @Post('password/register')
  register(@Body() body: { email?: unknown }) {
    return this.passwords.emailLink('REGISTER', body?.email)
  }

  @Post('password/reset')
  reset(@Body() body: { email?: unknown }) {
    return this.passwords.emailLink('RESET', body?.email)
  }

  @Post('password/register/complete')
  completeRegistration(@Body() body: { token?: unknown; password?: unknown; confirmation?: unknown }) {
    return this.passwords.finish('REGISTER', body)
  }

  @Post('password/reset/complete')
  completeReset(@Body() body: { token?: unknown; password?: unknown; confirmation?: unknown }) {
    return this.passwords.finish('RESET', body)
  }

  @Get('password/status')
  @UseGuards(AuthGuard('jwt'))
  passwordStatus(@Req() req: AuthRequest) {
    return this.passwords.status(req.user.userId!)
  }

  @Post('password/setup')
  @UseGuards(AuthGuard('jwt'))
  setupPassword(@Req() req: AuthRequest) {
    return this.passwords.emailLink('SETUP', req.user.email, req.user.userId!)
  }

  @Post('password/setup/complete')
  @UseGuards(AuthGuard('jwt'))
  completeSetup(@Req() req: AuthRequest, @Body() body: { token?: unknown; password?: unknown; confirmation?: unknown }) {
    return this.passwords.finish('SETUP', body, req.user.userId!)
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
