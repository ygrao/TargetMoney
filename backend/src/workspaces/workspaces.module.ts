import { Module } from '@nestjs/common'
import { APP_INTERCEPTOR } from '@nestjs/core'
import { WorkspacesController } from './workspaces.controller'
import { WorkspacesService } from './workspaces.service'
import { WorkspaceSharingController, WorkspaceInvitationsController } from './workspace-sharing.controller'
import { WorkspaceSharingService } from './workspace-sharing.service'
import { WorkspaceAccessInterceptor } from './workspace-access.interceptor'

@Module({
  controllers: [WorkspacesController, WorkspaceSharingController, WorkspaceInvitationsController],
  providers: [WorkspacesService, WorkspaceSharingService, { provide: APP_INTERCEPTOR, useClass: WorkspaceAccessInterceptor }],
})
export class WorkspacesModule {}
