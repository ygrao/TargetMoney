import { BadRequestException, Body, Controller, Get, Headers, Param, Post } from '@nestjs/common'
import { WorkspacesService } from './workspaces.service'

@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get()
  list(@Headers('x-user-email') email?: string) {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('A valid signed-in user email is required')
    }
    return this.workspaces.listForUser(email)
  }

  @Get(':workspaceId')
  get(@Param('workspaceId') workspaceId: string) {
    return this.workspaces.get(workspaceId)
  }

  @Post()
  create(@Body() body: {
    name?: string
    type?: 'PERSONAL' | 'BUSINESS'
    baseCurrency?: string
    userEmail?: string
    userName?: string
  }) {
    if (!body.name?.trim()) throw new BadRequestException('Workspace name is required')
    if (!body.userEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.userEmail)) {
      throw new BadRequestException('A valid user email is required')
    }
    if (body.baseCurrency && !/^[A-Za-z]{3}$/.test(body.baseCurrency)) {
      throw new BadRequestException('Base currency must be a three-letter code')
    }
    return this.workspaces.create(body as { name: string; type?: 'PERSONAL' | 'BUSINESS'; baseCurrency?: string; userEmail: string; userName?: string })
  }
}
