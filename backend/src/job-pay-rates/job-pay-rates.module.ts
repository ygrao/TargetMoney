import { Module } from '@nestjs/common'
import { JobPayRatesController } from './job-pay-rates.controller'
import { JobPayRatesService } from './job-pay-rates.service'

@Module({ controllers: [JobPayRatesController], providers: [JobPayRatesService] })
export class JobPayRatesModule {}
