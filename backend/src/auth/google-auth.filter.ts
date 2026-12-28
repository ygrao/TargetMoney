import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common'
import { Response } from 'express'

@Catch()
export class GoogleAuthFilter implements ExceptionFilter {
  catch(_exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>()
    if (!response.headersSent) {
      const frontend = process.env.FRONTEND_URL ?? 'http://localhost:5173'
      response.redirect(303, new URL('/auth/callback?error=google', frontend).toString())
    }
  }
}
