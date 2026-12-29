import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { WorkspaceSharingService } from './workspace-sharing.service'

type AuthRequest = Request & { user: { userId: string } }

@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/members')
export class WorkspaceSharingController {
  constructor(private readonly sharing: WorkspaceSharingService) {}
  @Get()
  details(@Param('workspaceId') id: string, @Req() req: AuthRequest) {
    return this.sharing.details(id, req.user.userId)
  }
  @Post('invitations')
  invite(@Param('workspaceId') id: string, @Req() req: AuthRequest, @Body() body: { email?: unknown; role?: unknown }) {
    return this.sharing.invite(id, req.user.userId, body?.email, body?.role)
  }
  @Delete('invitations/:invitationId')
  revoke(@Param('workspaceId') id: string, @Param('invitationId') invitationId: string, @Req() req: AuthRequest) {
    return this.sharing.revoke(id, req.user.userId, invitationId)
  }
  @Patch(':memberId')
  update(@Param('workspaceId') id: string, @Param('memberId') memberId: string, @Req() req: AuthRequest, @Body() body: { role?: unknown }) {
    return this.sharing.updateMember(id, req.user.userId, memberId, body?.role)
  }
  @Delete(':memberId')
  remove(@Param('workspaceId') id: string, @Param('memberId') memberId: string, @Req() req: AuthRequest) {
    return this.sharing.removeMember(id, req.user.userId, memberId)
  }
}

@UseGuards(JwtAuthGuard)
@Controller('workspace-invitations')
export class WorkspaceInvitationsController {
  constructor(private readonly sharing: WorkspaceSharingService) {}
  @Get()
  list(@Req() req: AuthRequest) {
    return this.sharing.incoming(req.user.userId)
  }
  @Post(':invitationId/respond')
  respond(@Param('invitationId') id: string, @Req() req: AuthRequest, @Body() body: { decision?: unknown }) {
    return this.sharing.respond(req.user.userId, id, body?.decision)
  }
}
