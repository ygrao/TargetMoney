import { ForbiddenException, UnauthorizedException } from '@nestjs/common'
import { Prisma, WorkspaceRole, WorkspaceType } from '@prisma/client'
import { effectiveTier, SubscriptionRecord, financeLimits } from '../subscriptions/plans'
import { isDemoAccount } from '../platform/platform-roles'

export const workspaceUserSelect = {
  id: true, email: true, accountStatus: true,
  subscription: { select: { tier: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true } },
} as const
export const workspaceMemberSelect = { id: true, userId: true, role: true, user: { select: workspaceUserSelect } } as const
export type MemberInfo = Prisma.WorkspaceMemberGetPayload<{ select: typeof workspaceMemberSelect }>
export type WorkspaceInfo = { id: string; type: WorkspaceType; members: MemberInfo[] }
export type WorkspaceDb = Prisma.TransactionClient

export function sharingEnabled(type: WorkspaceType, owner: { email: string; accountStatus: string; subscription: SubscriptionRecord | null } | undefined, now = new Date()) {
  if (!owner || owner.accountStatus !== 'ACTIVE' || isDemoAccount(owner.email)) return false
  const tier = effectiveTier(owner.subscription, now)
  return type === 'BUSINESS' ? tier === 'PRO' : tier === 'PREMIUM' || tier === 'PRO'
}
export function workspaceAccessFor(workspace: WorkspaceInfo, userId: string) {
  const member = workspace.members.find(m => m.userId === userId)
  if (!member || member.user.accountStatus !== 'ACTIVE') return null
  const owners = workspace.members.filter(m => m.role === 'OWNER')
  const ownerTier = owners.length === 1 && owners[0].user.accountStatus === 'ACTIVE' ? effectiveTier(owners[0].user.subscription) : 'FREE'
  const sharing = owners.length === 1 && sharingEnabled(workspace.type, owners[0].user)
  // Owners retain access to their own records even after a downgrade.
  if (member.role !== 'OWNER' && (!sharing || isDemoAccount(member.user.email))) return null
  return {
    role: member.role,
    memberId: member.id,
    sharingEnabled: sharing,
    ownerTier,
    finance: financeLimits(ownerTier),
    canManage: member.role === 'OWNER' || member.role === 'ADMIN',
    canEdit: member.role !== 'VIEWER',
  }
}

export async function requireWorkspaceAccess(db: WorkspaceDb, workspaceId: string, userId: string) {
  if (!userId) throw new UnauthorizedException()
  const workspace = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: { id: true, type: true, members: { where: { OR: [{ userId }, { role: 'OWNER' }] }, select: workspaceMemberSelect } },
  })
  const access = workspace && workspaceAccessFor(workspace, userId)
  if (!access) throw new ForbiddenException('You do not have access to this workspace')
  return access
}

export function canAssignRole(actorRole: WorkspaceRole, targetRole: WorkspaceRole) {
  return actorRole === 'OWNER' ? targetRole !== 'OWNER' : actorRole === 'ADMIN' && (targetRole === 'EDITOR' || targetRole === 'VIEWER')
}
export function requireAssignableRole(actorRole: WorkspaceRole, targetRole: WorkspaceRole) {
  if (!canAssignRole(actorRole, targetRole)) throw new ForbiddenException('You cannot manage this workspace role')
}
