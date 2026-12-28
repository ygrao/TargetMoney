import { Injectable } from '@nestjs/common'
import { Request } from 'express'
import { PassportStrategy } from '@nestjs/passport'
import { ExtractJwt, Strategy } from 'passport-jwt'

const jwtSecret = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'development-only-change-this-secret')
if (!jwtSecret) throw new Error('JWT_SECRET must be configured in production')

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: (request: Request) => {
        if (request?.cookies?.tm_session) return request.cookies.tm_session
        const cookieHeader = request?.headers?.cookie
        const sessionCookie = cookieHeader?.split(';').map((part: string) => part.trim()).find((part: string) => part.startsWith('tm_session='))
        if (sessionCookie) { try { return decodeURIComponent(sessionCookie.slice('tm_session='.length)) } catch { return null } }
        return ExtractJwt.fromAuthHeaderAsBearerToken()(request)
      },
      ignoreExpiration: false,
      algorithms: ['HS256'],
      secretOrKey: jwtSecret,
    })
  }

  validate(payload: { sub: string; email: string }) {
    return { userId: payload.sub, email: payload.email }
  }
}
