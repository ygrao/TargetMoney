import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { PassportModule } from '@nestjs/passport'
import { AuthController } from './auth.controller'
import { GoogleStrategy } from './google.strategy'
import { JwtStrategy } from './jwt.strategy'

const jwtSecret = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'development-only-change-this-secret')
if (!jwtSecret) throw new Error('JWT_SECRET must be configured in production')

@Module({
  imports: [
    PassportModule.register({ session: false }),
    JwtModule.register({
      secret: jwtSecret,
      signOptions: { expiresIn: '1h' },
    }),
  ],
  controllers: [AuthController],
  providers: [GoogleStrategy, JwtStrategy],
  exports: [JwtModule],
})
export class AuthModule {}
