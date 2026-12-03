import { Controller, Get } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async getHealth() {
    let database: 'connected' | 'unavailable' = 'connected'
    try {
      await this.prisma.$queryRaw`SELECT 1`
    } catch {
      database = 'unavailable'
    }

    return {
      status: database === 'connected' ? 'ok' : 'degraded',
      service: 'targetmoney-api',
      database,
      timestamp: new Date().toISOString(),
    }
  }
}
