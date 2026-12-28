import { ExecutionContext, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common'
import { AuthGuard } from '@nestjs/passport'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { Request, Response, CookieOptions } from 'express'

type OAuthRequest = Request & { googleState?: string }
const production = process.env.NODE_ENV === 'production'
const stateCookie = production ? '__Host-tm_google_state' : 'tm_google_state'
const stateOptions: CookieOptions = { httpOnly: true, secure: production, sameSite: 'lax', path: '/' }

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim())
export const newGoogleState = () => randomBytes(32).toString('hex')
export function readGoogleState(cookieHeader: string | undefined): string | undefined {
  const matches = (cookieHeader || '').split(';').map(value => value.trim()).filter(value => value.startsWith(stateCookie+'='))
  if (matches.length !== 1) return undefined
  const value = matches[0].slice(stateCookie.length+1)
  return /^[a-f0-9]{64}$/.test(value) ? value : undefined
}
export function validGoogleState(expected: string | undefined, actual: unknown): boolean {
  return typeof expected === 'string' && typeof actual === 'string' && /^[a-f0-9]{64}$/.test(expected) &&
    /^[a-f0-9]{64}$/.test(actual) && timingSafeEqual(Buffer.from(expected), Buffer.from(actual))
}

@Injectable()
export class GoogleAuthGuard extends AuthGuard('google') {
  getAuthenticateOptions(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<OAuthRequest>()
    return { session: false, ...(request.googleState ? { state: request.googleState } : {}) }
  }

  canActivate(context: ExecutionContext) {
    if (!googleConfigured()) throw new ServiceUnavailableException('Google sign-in is not configured yet')
    const request = context.switchToHttp().getRequest<OAuthRequest>()
    const response = context.switchToHttp().getResponse<Response>()
    if (request.path.endsWith('/callback')) {
      const expected = readGoogleState(request.headers.cookie)
      // The cookie is single use on this browser, including cancellation/error.
      response.clearCookie(stateCookie, stateOptions)
      if (!validGoogleState(expected, request.query.state) || request.query.error || typeof request.query.code !== 'string' || !request.query.code) {
        throw new UnauthorizedException('Google sign-in was cancelled or expired')
      }
    } else {
      request.googleState = newGoogleState()
      response.cookie(stateCookie, request.googleState, { ...stateOptions, maxAge: 10 * 60 * 1000 })
    }
    return super.canActivate(context)
  }
}
