import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { PassportModule } from '@nestjs/passport'
import { AuthController } from './auth.controller'
import { GoogleStrategy } from './google.strategy'
import { JwtStrategy } from './jwt.strategy'
import { GoogleAuthGuard, googleConfigured } from './google-auth.guard'
import { GoogleAuthFilter } from './google-auth.filter'
import { PasswordService } from './password.service'
import { AuthMailService } from './auth-mail.service'

const jwtSecret = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'development-only-change-this-secret')
if (!jwtSecret) throw new Error('JWT_SECRET must be configured in production')

@Module({
  imports: [
    PassportModule.register({ session: false }),
    JwtModule.register({
      secret: jwtSecret,
      signOptions: { expiresIn: '8h' },
    }),
  ],
  controllers: [AuthController],
  providers: [...(googleConfigured() ? [GoogleStrategy] : []), GoogleAuthGuard, GoogleAuthFilter, JwtStrategy, PasswordService, AuthMailService],
  exports: [JwtModule],
})
export class AuthModule {}
