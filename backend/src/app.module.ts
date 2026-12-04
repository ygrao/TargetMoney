import { Module } from '@nestjs/common'
import { HealthModule } from './health/health.module'
import { AccountsModule } from './accounts/accounts.module'
import { PrismaModule } from './prisma/prisma.module'
import { WorkspacesModule } from './workspaces/workspaces.module'
import { AuthModule } from './auth/auth.module'
import { TransactionsModule } from './transactions/transactions.module'
import { CurrencyModule } from './currency/currency.module'

@Module({ imports: [PrismaModule, HealthModule, AccountsModule, WorkspacesModule, AuthModule, TransactionsModule, CurrencyModule] })
export class AppModule {}
