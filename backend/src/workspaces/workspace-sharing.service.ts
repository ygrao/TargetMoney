import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common'
import { Prisma, WorkspaceRole } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { normalizeEmail } from '../auth/password-crypto'
import { isDemoAccount } from '../platform/platform-roles'
import { requireWorkspaceAccess, requireAssignableRole, WorkspaceDb, workspaceUserSelect } from './workspace-access'

const inviteSelect = { id: true, workspaceId: true, email: true, role: true, status: true, expiresAt: true, createdAt: true, invitedById: true } as const
const invitationDays = 7
const unavailable = () => new ForbiddenException('This invitation is no longer available')
function requestedRole(input: unknown): WorkspaceRole {
  if (input !== 'ADMIN' && input !== 'EDITOR' && input !== 'VIEWER') throw new BadRequestException('Choose Administrator, Editor or Viewer')
  return input
}
function validId(id: string) {
  if (typeof id !== 'string' || !id || id.length > 128) throw new BadRequestException('Invalid ID')
}

@Injectable()
export class WorkspaceSharingService {
  constructor(private readonly prisma: PrismaService) {}

  private async serial<T>(fn: (tx: WorkspaceDb) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002','P2034'].includes(error.code)) throw new ConflictException('Workspace membership changed. Refresh and try again.')
      throw error
    }
  }
  private async manager(db: WorkspaceDb, workspaceId: string, actorId: string, requireSharing = false) {
    const access = await requireWorkspaceAccess(db, workspaceId, actorId)
    if (!access.canManage) throw new ForbiddenException('Only workspace owners and administrators can manage members')
    if (requireSharing && !access.sharingEnabled) throw new ForbiddenException('An active Premium or Pro owner subscription is required to share this workspace')
    return access
  }
  private async account(db: WorkspaceDb, userId: string) {
    const user = await db.user.findUnique({ where: { id: userId }, select: workspaceUserSelect })
    if (!user || user.accountStatus !== 'ACTIVE') throw new UnauthorizedException()
    return user
  }
  private async validInviter(db: WorkspaceDb, invitation: { workspaceId: string; invitedById: string; role: WorkspaceRole }) {
    try {
      const access = await this.manager(db, invitation.workspaceId, invitation.invitedById, true)
      requireAssignableRole(access.role, invitation.role)
      return true
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof UnauthorizedException) return false
      throw error
    }
  }

  async details(workspaceId: string, actorId: string) {
    const access = await requireWorkspaceAccess(this.prisma, workspaceId, actorId)
    // Editors/viewers see their role, not other people's emails or pending invitations.
    if (!access.canManage) return { ...access, members: [], invitations: [] }
    const [members, invitations] = await Promise.all([
      this.prisma.workspaceMember.findMany({ where: { workspaceId }, select: { id: true, role: true, user: { select: { email: true, accountStatus: true } } }, orderBy: { createdAt: 'asc' } }),
      this.prisma.workspaceInvitation.findMany({ where: { workspaceId, status: 'PENDING', expiresAt: { gt: new Date() } }, select: inviteSelect, orderBy: { createdAt: 'desc' } }),
    ])
    return { ...access, members: members.map(m => ({ id: m.id, role: m.role, email: m.user.email, accountStatus: m.user.accountStatus })), invitations }
  }

  async invite(workspaceId: string, actorId: string, emailInput: unknown, roleInput: unknown) {
    const email = normalizeEmail(emailInput)
    const role = requestedRole(roleInput)
    if (isDemoAccount(email)) throw new BadRequestException('The shared demo login cannot be invited to a private workspace')
    return this.serial(async tx => {
      const access = await this.manager(tx, workspaceId, actorId, true)
      requireAssignableRole(access.role, role)
      const actor = await this.account(tx, actorId)
      if (actor.email.toLowerCase() === email) throw new BadRequestException('You already belong to this workspace')
      const existing = await tx.workspaceMember.findFirst({ where: { workspaceId, user: { email: { equals: email, mode: 'insensitive' } } }, select: { id: true } })
      if (existing) throw new ConflictException('This email already belongs to the workspace')
      const now = new Date()
      const current = await tx.workspaceInvitation.findFirst({ where: { workspaceId, email, status: 'PENDING', expiresAt: { gt: now } }, select: inviteSelect })
      if (current) throw new ConflictException('An active invitation already exists for this email. Revoke it before sending another.')
      // Bound outstanding invitations without limiting the number of accepted family members.
      const pending = await tx.workspaceInvitation.count({ where: { workspaceId, status: 'PENDING', expiresAt: { gt: now } } })
      if (pending >= 50) throw new BadRequestException('Too many outstanding invitations. Revoke unused invitations first.')
      return tx.workspaceInvitation.create({ data: { workspaceId, email, role, invitedById: actorId, expiresAt: new Date(now.getTime()+invitationDays*86400000) }, select: inviteSelect })
    })
  }

  async revoke(workspaceId: string, actorId: string, invitationId: string) {
    validId(invitationId)
    return this.serial(async tx => {
      const access = await this.manager(tx, workspaceId, actorId)
      const invitation = await tx.workspaceInvitation.findFirst({ where: { id: invitationId, workspaceId, status: 'PENDING' }, select: inviteSelect })
      if (!invitation) throw new NotFoundException('Pending invitation not found')
      requireAssignableRole(access.role, invitation.role)
      const changed = await tx.workspaceInvitation.updateMany({ where: { id: invitation.id, status: 'PENDING' }, data: { status: 'REVOKED' } })
      if (changed.count !== 1) throw new ConflictException('Invitation changed. Refresh and try again.')
      return { success: true }
    })
  }

  async updateMember(workspaceId: string, actorId: string, memberId: string, input: unknown) {
    validId(memberId)
    const role = requestedRole(input)
    return this.serial(async tx => {
      const access = await this.manager(tx, workspaceId, actorId, true)
      const member = await tx.workspaceMember.findFirst({ where: { id: memberId, workspaceId }, select: { id: true, userId: true, role: true } })
      if (!member) throw new NotFoundException('Workspace member not found')
      if (member.userId === actorId) throw new ForbiddenException('You cannot change your own workspace role')
      requireAssignableRole(access.role, member.role)
      requireAssignableRole(access.role, role)
      const result = await tx.workspaceMember.updateMany({ where: { id: member.id, workspaceId, role: member.role }, data: { role } })
      if (result.count !== 1) throw new ConflictException('Member changed. Refresh and try again.')
      return { id: member.id, role }
    })
  }

  async removeMember(workspaceId: string, actorId: string, memberId: string) {
    validId(memberId)
    return this.serial(async tx => {
      const access = await this.manager(tx, workspaceId, actorId)
      const member = await tx.workspaceMember.findFirst({ where: { id: memberId, workspaceId }, select: { id: true, userId: true, role: true } })
      if (!member) throw new NotFoundException('Workspace member not found')
      if (member.userId === actorId) throw new ForbiddenException('You cannot remove yourself here')
      requireAssignableRole(access.role, member.role)
      // Revoke invitations issued by a departing member; no orphaned grants.
      await tx.workspaceInvitation.updateMany({ where: { workspaceId, invitedById: member.userId, status: 'PENDING' }, data: { status: 'REVOKED' } })
      const result = await tx.workspaceMember.deleteMany({ where: { id: member.id, workspaceId, role: member.role } })
      if (result.count !== 1) throw new ConflictException('Member changed. Refresh and try again.')
      return { success: true }
    })
  }

  async incoming(actorId: string) {
    const user = await this.account(this.prisma, actorId)
    if (isDemoAccount(user.email)) return []
    const rows = await this.prisma.workspaceInvitation.findMany({
      where: { email: user.email.toLowerCase(), status: 'PENDING', expiresAt: { gt: new Date() } },
      select: { ...inviteSelect, workspace: { select: { name: true, type: true } } },
      orderBy: { createdAt: 'desc' },
    })
    const visible = []
    for (const invitation of rows) {
      if (await this.validInviter(this.prisma, invitation)) visible.push({
        id: invitation.id, workspaceId: invitation.workspaceId, name: invitation.workspace.name, type: invitation.workspace.type,
        role: invitation.role, expiresAt: invitation.expiresAt,
      })
    }
    return visible
  }

  async respond(actorId: string, invitationId: string, decision: unknown) {
    validId(invitationId)
    if (decision !== 'ACCEPT' && decision !== 'DECLINE') throw new BadRequestException('Choose Accept or Decline')
    return this.serial(async tx => {
      const user = await this.account(tx, actorId)
      if (isDemoAccount(user.email)) throw unavailable()
      const invitation = await tx.workspaceInvitation.findFirst({
        where: { id: invitationId, email: user.email.toLowerCase(), status: 'PENDING', expiresAt: { gt: new Date() } }, select: inviteSelect,
      })
      if (!invitation) throw unavailable()
      if (decision === 'ACCEPT' && (!await this.validInviter(tx, invitation) || invitation.role === 'OWNER')) throw unavailable()
      const changed = await tx.workspaceInvitation.updateMany({
        where: { id: invitation.id, email: user.email.toLowerCase(), status: 'PENDING', expiresAt: { gt: new Date() } },
        data: { status: decision === 'ACCEPT' ? 'ACCEPTED' : 'DECLINED' },
      })
      if (changed.count !== 1) throw unavailable()
      if (decision === 'ACCEPT') {
        // Never overwrite an existing (possibly stronger) role or transfer ownership.
        const existing = await tx.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: invitation.workspaceId, userId: actorId } } })
        if (existing) throw new ConflictException('You already belong to this workspace')
        await tx.workspaceMember.create({ data: { workspaceId: invitation.workspaceId, userId: actorId, role: invitation.role } })
      }
      return { success: true, workspaceId: invitation.workspaceId, accepted: decision === 'ACCEPT' }
    })
  }
}
