import { Module } from '@nestjs/common'
import { HealthModule } from './health/health.module'
import { AccountsModule } from './accounts/accounts.module'
import { PrismaModule } from './prisma/prisma.module'
import { WorkspacesModule } from './workspaces/workspaces.module'
import { AuthModule } from './auth/auth.module'
import { TransactionsModule } from './transactions/transactions.module'
import { CurrencyModule } from './currency/currency.module'
import { LoansModule } from './loans/loans.module'
import { TasksModule } from './tasks/tasks.module'
import { TargetsModule } from './targets/targets.module'
import { ExpenseSchedulesModule } from './expense-schedules/expense-schedules.module'
import { ForecastModule } from './forecast/forecast.module'
import { ReportsModule } from './reports/reports.module'
import { JobPayRatesModule } from './job-pay-rates/job-pay-rates.module'
import { BudgetsModule } from './budgets/budgets.module'

@Module({ imports: [PrismaModule, HealthModule, AccountsModule, WorkspacesModule, AuthModule, TransactionsModule, CurrencyModule, LoansModule, TasksModule, TargetsModule, ExpenseSchedulesModule, ForecastModule, ReportsModule, JobPayRatesModule, BudgetsModule] })
export class AppModule {}
