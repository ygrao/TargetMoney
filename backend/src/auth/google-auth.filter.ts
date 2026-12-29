import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common'
import { Response } from 'express'
import { appUrl } from './app-origin'

@Catch()
export class GoogleAuthFilter implements ExceptionFilter {
  catch(_exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>()
    if (!response.headersSent) {
      const frontend = appUrl()
      response.redirect(303, new URL('/auth/callback?error=google', frontend).toString())
    }
  }
}
