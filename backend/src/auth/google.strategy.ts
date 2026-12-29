import { Injectable, UnauthorizedException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PassportStrategy } from '@nestjs/passport'
import { Strategy, Profile } from 'passport-google-oauth20'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(private readonly prisma: PrismaService) {
    super({
      clientID: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      callbackURL: process.env.GOOGLE_CALLBACK_URL ?? 'http://localhost:3000/api/auth/google/callback',
      scope: ['openid', 'email', 'profile'],
    })
  }

  async validate(_accessToken: string, _refreshToken: string, profile: Profile) {
    const subject = profile.id
    const verifiedEmail = profile.emails?.find(item => item.verified === true)?.value?.trim().toLowerCase()
    if (typeof subject !== 'string' || !subject || subject.length > 255 || !verifiedEmail) {
      throw new UnauthorizedException('Google did not provide a verified identity')
    }
    const linked = await this.prisma.googleIdentity.findUnique({ where: { subject }, include: { user: true } })
    if (linked) {
      if (linked.user.accountStatus !== 'ACTIVE') throw new UnauthorizedException('Sign-in could not be completed. Contact support.')
      return linked.user
    }
    // Do not silently merge with an existing account (including the QA demo).
    // A matching email by itself is not proof of ownership of that account.
    if (await this.prisma.user.findUnique({ where: { email: verifiedEmail } })) {
      throw new UnauthorizedException('Sign-in could not be completed. Contact support.')
    }
    try {
      return await this.prisma.user.create({
        data: {
          email: verifiedEmail,
          name: profile.displayName || null,
          avatarUrl: profile.photos?.[0]?.value,
          googleIdentity: { create: { subject } },
        },
      })
    } catch (error) {
      // A simultaneous first login may have created the same identity.
      // Never resolve a conflict through another user's email.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.googleIdentity.findUnique({ where: { subject }, include: { user: true } })
        if (existing && existing.user.accountStatus === 'ACTIVE') return existing.user
        throw new UnauthorizedException('Sign-in could not be completed. Contact support.')
      }
      throw error
    }
  }
}
