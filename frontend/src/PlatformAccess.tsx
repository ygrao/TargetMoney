import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { planName } from './Subscriptions'

type Api = (path: string, init?: RequestInit) => Promise<any>
export type PlatformRole = 'USER' | 'ADMIN' | 'SITE_OWNER'
export type PlatformAccess = { accountId: string; role: PlatformRole; permissions: { viewUserDirectory: boolean; manageAdministratorRoles: boolean } }
type UserRow = { id: string; email: string; createdAt: string; role: PlatformRole; plan: 'FREE' | 'PREMIUM' | 'PRO'; demo: boolean }
type Directory = { page: number; hasNext: boolean; users: UserRow[] }

export const roleName = (role: PlatformRole) => role === 'SITE_OWNER' ? 'Site Owner' : role === 'ADMIN' ? 'Administrator' : 'Regular User'

export function PlatformAccount({ access }: { access: PlatformAccess | null }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!access) return
    try { await navigator.clipboard.writeText(access.accountId); setCopied(true) }
    catch { setCopied(false) }
  }
  if (!access) return null
  return <section className="panel platform-account">
    <h2>Account access</h2>
    <div className="platform-role"><ShieldCheck size={19}/><strong>{roleName(access.role)}</strong></div>
    <p>Site roles are independent of subscription plans and workspace permissions.</p>
    <label>Account ID <code className="account-id">{access.accountId}</code></label>
    <button type="button" className="secondary" onClick={copy}>{copied?'Copied':'Copy account ID'}</button>
  </section>
}

export function Administration({ api, access }: { api: Api; access: PlatformAccess | null }) {
  const [directory, setDirectory] = useState<Directory | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const canView = Boolean(access?.permissions.viewUserDirectory)
  const canManage = Boolean(access?.permissions.manageAdministratorRoles)
  useEffect(() => {
    let active = true
    setDirectory(null)
    setError('')
    if (!canView) { setLoading(false); return }
    setLoading(true)
    api('/platform/users?page='+page).then(data => { if (active) setDirectory(data) }).catch(e => { if (active) setError(e.message || 'Could not load the user directory.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [page, canView])
  const changeRole = async (user: UserRow) => {
    const role = user.role === 'ADMIN' ? 'USER' : 'ADMIN'
    if (!canManage || user.demo || user.role === 'SITE_OWNER') return
    if (!window.confirm((role === 'ADMIN' ? 'Grant Administrator access to ' : 'Remove Administrator access from ') + user.email + '?')) return
    setBusy(user.id);setError('');setNotice('')
    try {
      const result = await api('/platform/users/'+encodeURIComponent(user.id)+'/role', { method:'PATCH', body: JSON.stringify({ role }) })
      setDirectory(old => old ? { ...old, users: old.users.map(row => row.id === user.id ? { ...row, role: result.role } : row) } : old)
      setNotice('Account role updated.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not change role.') }
    finally { setBusy('') }
  }
  if (!canView) return <section className="panel"><p role="status">Site administration access is required.</p></section>
  return <section className="panel administration-panel">
    <div className="panel-heading"><div><h2>User directory</h2><p>Account roles and subscriptions. Financial workspace data is not exposed here.</p></div></div>
    {notice && <div className="success-banner" role="status">{notice}</div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {loading ? <p role="status">Loading users…</p> : directory && <>
      {directory.users.length === 0 && <p>No users on this page.</p>}
      <div className="admin-users">{directory.users.map(user => <article key={user.id} className="admin-user">
        <div className="admin-user-detail"><strong>{user.email}</strong><small>Joined {new Date(user.createdAt).toLocaleDateString()}</small></div>
        <div className="admin-user-status"><span>{roleName(user.role)}{user.demo?' · Demo':''}</span><span>{planName(user.plan)} plan</span></div>
        {canManage && user.role !== 'SITE_OWNER' && !user.demo && <button className="secondary" disabled={Boolean(busy)} onClick={()=>void changeRole(user)}>{busy===user.id?'Saving…':user.role==='ADMIN'?'Remove administrator':'Make administrator'}</button>}
      </article>)}</div>
      <div className="admin-pagination">
        <button className="secondary" disabled={page<=1||Boolean(busy)} onClick={()=>{setNotice('');setPage(page-1)}}>Previous</button><span>Page {page}</span>
        <button className="secondary" disabled={!directory.hasNext||Boolean(busy)} onClick={()=>{setNotice('');setPage(page+1)}}>Next</button>
      </div>
    </>}
  </section>
}
