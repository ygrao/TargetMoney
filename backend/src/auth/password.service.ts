import { BadRequestException, HttpException, HttpStatus, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { PasswordPurpose, Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { AuthMailService, authMailConfigured } from './auth-mail.service'
import { hashPassword, newPasswordToken, normalizeEmail, readPasswordToken, tokenDigest, validNewPassword, verifyPassword } from './password-crypto'

const demoEmail = 'demo@targetmoney.test'
const invalidLink = () => new BadRequestException('Invalid or expired link. Request a new one.')
const accepted = { message: 'If this email is eligible, we will send a link. Check your inbox and spam folder.' }
const loginError = () => new UnauthorizedException('Email or password is incorrect.')

@Injectable()
export class PasswordService {
  constructor(private readonly prisma: PrismaService, private readonly mail: AuthMailService) {}

  // Persist counters across deploys. Atomic increments prevent concurrent requests
  // bypassing limits. A global bound also limits distributed hashing/email abuse.
  async limit(key: string, count: number, milliseconds: number) {
    const now = Date.now()
    const end = (Math.floor(now / milliseconds) + 1) * milliseconds
    const bucket = await this.prisma.authThrottle.upsert({
      where: { key: tokenDigest(key + ':' + end) },
      create: { key: tokenDigest(key + ':' + end), expiresAt: new Date(end) },
      update: { count: { increment: 1 } },
    })
    if (bucket.count > count) throw new HttpException('Too many attempts. Please try again later.', HttpStatus.TOO_MANY_REQUESTS)
  }

  async cleanExpired() {
    const now = new Date()
    await this.prisma.authThrottle.deleteMany({ where: { expiresAt: { lt: now } } })
    await this.prisma.passwordLink.deleteMany({ where: { expiresAt: { lt: now } } })
  }

  async login(body: { email?: unknown; password?: unknown }) {
    await this.limit('password-login-global', 60, 60_000)
    await this.cleanExpired()
    const email = normalizeEmail(body?.email)
    await this.limit('password-login:' + email, 10, 15 * 60_000)
    const user = await this.prisma.user.findUnique({ where: { email }, include: { passwordCredential: true } })
    const valid = await verifyPassword(body?.password, user?.passwordCredential?.hash)
    if (!valid || !user || user.accountStatus !== 'ACTIVE' || email === demoEmail) throw loginError()
    return { id: user.id, email: user.email, sessionVersion: user.sessionVersion }
  }

  async emailLink(purpose: 'REGISTER' | 'RESET' | 'SETUP', emailInput: unknown, signedInId?: string) {
    if (!authMailConfigured()) throw new ServiceUnavailableException('Email delivery is not configured yet.')
    await this.limit('password-mail-global', 30, 60_000)
    const email = normalizeEmail(emailInput)
    await this.limit('password-mail:' + email, 3, 60 * 60_000)
    await this.cleanExpired()
    const user = await this.prisma.user.findUnique({ where: { email }, include: { passwordCredential: true, googleIdentity: true } })
    const eligible = email !== demoEmail && (
      purpose === 'REGISTER' ? !user :
      purpose === 'RESET' ? Boolean(user?.accountStatus === 'ACTIVE' && user?.passwordCredential) :
      Boolean(user && user.accountStatus === 'ACTIVE' && user.id === signedInId && user.googleIdentity && !user.passwordCredential)
    )
    const token = newPasswordToken()
    // Both eligible and ineligible requests follow the same DB path and response.
    await this.prisma.passwordLink.create({ data: {
      digest: tokenDigest(token), email, purpose,
      userId: eligible && purpose !== 'REGISTER' ? user!.id : null,
      sessionVersion: eligible && purpose !== 'REGISTER' ? user!.sessionVersion : null,
      expiresAt: new Date(Date.now() + 30 * 60_000),
    } })
    // Delivery runs independently of the HTTP response, which never reveals an account.
    if (eligible) void this.mail.sendLink(email, purpose, token)
    return accepted
  }

  async finish(purpose: PasswordPurpose, body: { token?: unknown; password?: unknown; confirmation?: unknown }, signedInId?: string) {
    await this.limit('password-complete-global', 60, 60_000)
    await this.cleanExpired()
    const digest = readPasswordToken(body?.token)
    await this.limit('password-link:' + digest, 10, 15 * 60_000)
    const password = validNewPassword(body?.password, body?.confirmation)
    const link = await this.prisma.passwordLink.findUnique({ where: { digest } })
    if (!link || link.purpose !== purpose || link.usedAt || link.expiresAt <= new Date() || link.email === demoEmail) throw invalidLink()
    if (purpose === 'SETUP' && (!signedInId || signedInId !== link.userId)) throw invalidLink()
    if (purpose !== 'REGISTER' && (!link.userId || link.sessionVersion === null)) throw invalidLink()
    const hash = await hashPassword(password)
    try {
      await this.prisma.$transaction(async tx => {
        const claimed = await tx.passwordLink.updateMany({ where: { digest, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } })
        if (claimed.count !== 1) throw invalidLink()
        if (purpose === 'REGISTER') {
          if (await tx.user.findUnique({ where: { email: link.email } })) throw invalidLink()
          await tx.user.create({ data: { email: link.email, passwordCredential: { create: { hash } } } })
        } else {
          // Match the original account and credential epoch. Concurrent reset/setup
          // attempts cannot both change credentials, even with different links.
          const changed = await tx.user.updateMany({ where: {
            id: link.userId!, email: link.email, sessionVersion: link.sessionVersion!, accountStatus: 'ACTIVE',
            ...(purpose === 'SETUP' ? { passwordCredential: { is: null }, googleIdentity: { isNot: null } } : { passwordCredential: { isNot: null } }),
          }, data: { sessionVersion: { increment: 1 } } })
          if (changed.count !== 1) throw invalidLink()
          if (purpose === 'SETUP') await tx.passwordCredential.create({ data: { userId: link.userId!, hash } })
          else await tx.passwordCredential.update({ where: { userId: link.userId! }, data: { hash } })
        }
        // Outstanding sibling links cannot be used after the credential change.
        await tx.passwordLink.updateMany({ where: { email: link.email, usedAt: null }, data: { usedAt: new Date() } })
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002','P2034'].includes(error.code)) throw invalidLink()
      throw error
    }
    if (purpose !== 'REGISTER') void this.mail.passwordChanged(link.email)
    return { success: true }
  }

  async status(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { passwordCredential: true, googleIdentity: true } })
    if (!user) throw new UnauthorizedException()
    return { email: user.email, passwordSet: Boolean(user.passwordCredential), googleLinked: Boolean(user.googleIdentity), demo: user.email === demoEmail, emailAvailable: authMailConfigured() }
  }
}
