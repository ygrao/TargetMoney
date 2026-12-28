import { Injectable, Logger } from '@nestjs/common'
import { PasswordPurpose } from '@prisma/client'

export const authMailConfigured = () => Boolean(process.env.RESEND_API_KEY?.trim() && process.env.AUTH_EMAIL_FROM?.trim())
export function passwordLinkUrl(purpose: PasswordPurpose, token: string): string {
  const url = new URL('/auth/password', process.env.FRONTEND_URL || 'http://localhost:5173')
  url.hash = new URLSearchParams({ mode: purpose.toLowerCase(), token }).toString()
  return url.href
}

@Injectable()
export class AuthMailService {
  private readonly logger = new Logger(AuthMailService.name)
  async send(to: string, subject: string, text: string) {
    if (!authMailConfigured()) return
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: process.env.AUTH_EMAIL_FROM, to: [to], subject, text }),
        signal: AbortSignal.timeout(12000),
      })
      if (!response.ok) this.logger.warn('Authentication email delivery failed (HTTP ' + response.status + '). Check sender configuration.')
    } catch {
      // Do not log email addresses, credentials, URLs or provider response bodies.
      this.logger.warn('Authentication email delivery failed. Check sender configuration.')
    }
  }
  sendLink(email: string, purpose: PasswordPurpose, token: string) {
    const subject = purpose === 'REGISTER' ? 'Verify your TargetMoney email' : purpose === 'SETUP' ? 'Set your TargetMoney password' : 'Reset your TargetMoney password'
    return this.send(email, subject, subject + '\n\nOpen this one-time link within 30 minutes:\n' +
      passwordLinkUrl(purpose, token) + '\n\nIf you did not request this, ignore this email. Never share the link.')
  }
  passwordChanged(email: string) {
    return this.send(email, 'Your TargetMoney password was changed', 'Your TargetMoney password has been set or changed. Previous sessions have been invalidated. If this was not you, use the password reset option or contact support.')
  }
}
