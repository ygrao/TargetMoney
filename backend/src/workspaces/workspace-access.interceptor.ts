import { CallHandler, ExecutionContext, ForbiddenException, Injectable, NestInterceptor } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { requireWorkspaceAccess } from './workspace-access'

// Global, after JWT authentication and before any controller method. All existing
// financial routes carry :workspaceId; new routes inherit this same boundary.
@Injectable()
export class WorkspaceAccessInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    const req = context.switchToHttp().getRequest()
    const workspaceId = req.params?.workspaceId
    if (typeof workspaceId !== 'string') return next.handle()
    const access = await requireWorkspaceAccess(this.prisma, workspaceId, req.user?.userId)
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      if (!access.canEdit) throw new ForbiddenException('This workspace is read-only for your role')
      // Editing financial records is distinct from managing workspace-wide settings.
      const path = String(req.route?.path ?? req.path)
      if ((/\/settings\/?$/.test(path) || /\/members(?:\/|$)/.test(path)) && !access.canManage) throw new ForbiddenException('Only workspace administrators can change settings')
    }
    return next.handle()
  }
}
