import { Module } from '@nestjs/common'
import { ExpenseSchedulesController } from './expense-schedules.controller'
import { ExpenseSchedulesService } from './expense-schedules.service'

@Module({ controllers: [ExpenseSchedulesController], providers: [ExpenseSchedulesService] })
export class ExpenseSchedulesModule {}
