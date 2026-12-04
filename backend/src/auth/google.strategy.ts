import { Injectable } from '@nestjs/common'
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
      scope: ['email', 'profile'],
    })
  }

  async validate(_accessToken: string, _refreshToken: string, profile: Profile) {
    const email = profile.emails?.[0]?.value?.toLowerCase()
    if (!email) throw new Error('Google account did not provide an email address')
    return this.prisma.user.upsert({
      where: { email },
      update: { name: profile.displayName || undefined, avatarUrl: profile.photos?.[0]?.value },
      create: { email, name: profile.displayName || null, avatarUrl: profile.photos?.[0]?.value },
    })
  }
}
