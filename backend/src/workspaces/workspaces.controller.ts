import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import { Request } from 'express'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { WorkspacesService } from './workspaces.service'

type AuthenticatedRequest = Request & { user: { userId: string; email: string } }

@UseGuards(JwtAuthGuard)
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.workspaces.listForUser(req.user.email)
  }

  @Get(':workspaceId')
  get(@Param('workspaceId') workspaceId: string, @Req() req: AuthenticatedRequest) {
    return this.workspaces.getForUser(workspaceId, req.user.userId)
  }

  @Patch(':workspaceId/settings')
  settings(@Param('workspaceId') id:string,@Req() req:AuthenticatedRequest,@Body() body:{workingDays?:number[];preferredAccountId?:string|null;displayTimeZone?:string|null;dateFormat?:string|null}) {
    return this.workspaces.settings(id,req.user.userId,body)
  }
  @Post()
  create(@Body() body: {
    name?: string
    type?: 'PERSONAL' | 'BUSINESS'
    baseCurrency?: string
  }, @Req() req: AuthenticatedRequest) {
    if (!body.name?.trim()) throw new BadRequestException('Workspace name is required')
    if (body.baseCurrency && !/^[A-Za-z]{3}$/.test(body.baseCurrency)) {
      throw new BadRequestException('Base currency must be a three-letter code')
    }
    return this.workspaces.create({
      ...body,
      name: body.name,
      userEmail: req.user.email,
    })
  }
}
