import { AssignedPlatformRole } from '@prisma/client'

export type PlatformRole = 'USER' | 'ADMIN' | 'SITE_OWNER'
export type RoleAccount = { id: string; email: string; platformRole: AssignedPlatformRole }

export const isDemoAccount = (email: string) => email.toLowerCase() === 'demo@targetmoney.test'

export function effectivePlatformRole(account: RoleAccount, configuredOwner = process.env.SITE_OWNER_USER_ID?.trim()): PlatformRole {
  if (isDemoAccount(account.email)) return 'USER'
  if (configuredOwner && account.id === configuredOwner) return 'SITE_OWNER'
  return account.platformRole === 'ADMIN' ? 'ADMIN' : 'USER'
}

export function platformPermissions(role: PlatformRole) {
  return {
    viewUserDirectory: role === 'ADMIN' || role === 'SITE_OWNER',
    manageAdministratorRoles: role === 'SITE_OWNER',
    manageAccounts: role === 'SITE_OWNER',
    manageSubscriptions: role === 'SITE_OWNER',
    viewAuditLog: role === 'SITE_OWNER',
  }
}
