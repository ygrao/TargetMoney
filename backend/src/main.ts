import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'
import { Request, Response, NextFunction } from 'express'
import { allowedWriteOrigin } from './auth/request-origin'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  app.setGlobalPrefix('api')
  const frontend = process.env.FRONTEND_URL ?? 'http://localhost:5173'
  app.enableCors({ origin: new URL(frontend).origin, credentials: true })
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!allowedWriteOrigin(req.method, req.headers.origin, req.headers.cookie, frontend)) {
      res.status(403).json({ message: 'Request origin is not allowed' })
      return
    }
    next()
  })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }))
  await app.listen(Number(process.env.PORT ?? 3000))
}
void bootstrap()
