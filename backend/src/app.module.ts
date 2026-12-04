import { Module } from '@nestjs/common'
import { HealthModule } from './health/health.module'
import { AccountsModule } from './accounts/accounts.module'
import { PrismaModule } from './prisma/prisma.module'
import { WorkspacesModule } from './workspaces/workspaces.module'
import { AuthModule } from './auth/auth.module'

@Module({ imports: [PrismaModule, HealthModule, AccountsModule, WorkspacesModule, AuthModule] })
export class AppModule {}
