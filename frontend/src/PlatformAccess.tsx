import { FormEvent, useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { planName } from './Subscriptions'
import PricingManagement from './PricingManagement'

type Api = (path: string, init?: RequestInit) => Promise<any>
export type PlatformRole = 'USER' | 'ADMIN' | 'SITE_OWNER'
export type PlatformAccess = { accountId: string; role: PlatformRole; permissions: { viewUserDirectory: boolean; manageAdministratorRoles: boolean; manageAccounts: boolean; manageSubscriptions: boolean; viewAuditLog: boolean } }
type Tier = 'FREE' | 'PREMIUM'
type AccountStatus = 'ACTIVE' | 'SUSPENDED'
type GrantType = 'MANUAL' | 'COMPLIMENTARY'
type UserRow = { id: string; email: string; createdAt: string; lastLoginAt: string | null; role: PlatformRole; plan: Tier; recordedTier: Tier; accountStatus: AccountStatus; demo: boolean; expiresAt: string | null; grantType: GrantType | null; status: string | null; providerManaged: boolean; testMode?: boolean }
type Directory = { page: number; total: number; hasNext: boolean; users: UserRow[] }
type Stats = { total: number; active: number; suspended: number; free: number; premium: number; newLast30Days: number }
type AuditEntry = { id: string; actor: string; target: string; createdAt: string; action: string; before: Record<string, unknown>; after: Record<string, unknown> }
type Audit = { page: number; hasNext: boolean; events: AuditEntry[] }
type Filters = { search: string; role: string; status: string; plan: string }
const emptyFilters: Filters = { search: '', role: '', status: '', plan: '' }
const date = (value: string) => new Date(value).toLocaleDateString('en-AU')
const dateTime = (value: string) => new Date(value).toLocaleString('en-AU', {dateStyle:'short',timeStyle:'short'})
const statusName = (value: unknown) => value === 'SUSPENDED' ? 'Suspended' : 'Active'
const grantName = (value: unknown) => value === 'COMPLIMENTARY' ? 'Complimentary' : value === 'MANUAL' ? 'Manual' : ''
function localDate(value: Date) {
  return [value.getFullYear(), String(value.getMonth()+1).padStart(2,'0'),String(value.getDate()).padStart(2,'0')].join('-')
}
function defaultExpiry() { const next = new Date(); next.setDate(next.getDate()+30); return localDate(next) }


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

function Pagination({ page, hasNext, disabled, setPage }: { page: number; hasNext: boolean; disabled?: boolean; setPage: (page:number)=>void }) {
  return <div className="admin-pagination">
    <button className="secondary" disabled={page<=1||disabled} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page}</span>
    <button className="secondary" disabled={!hasNext||disabled} onClick={()=>setPage(page+1)}>Next</button>
  </div>
}

function auditValue(action: string, data: Record<string, unknown>) {
  if (action === 'ROLE_CHANGED') return roleName(data.role as PlatformRole)
  if (action === 'ACCOUNT_STATUS_CHANGED') return statusName(data.accountStatus)
  if (action === 'PRICING_CHANGED') {
    const price = (value: unknown) => typeof value==='number'?'A$'+(value/100).toLocaleString('en-AU',{minimumFractionDigits:2,maximumFractionDigits:2}):'—'
    return ['Intro annual '+price(data.introAmountMinor)+(data.introEnabled?' enabled':' disabled'),'Monthly '+price(data.monthlyAmountMinor)+(data.monthlyEnabled?' enabled':' disabled'),'Annual '+price(data.annualAmountMinor)+(data.annualEnabled?' enabled':' disabled'),typeof data.introEndsAt==='string'?'Offer ends '+dateTime(data.introEndsAt):'No offer expiry'].join(' · ')
  }
  // Preserve the historical name of retired plans in audit history only.
  const auditPlanName = (value: unknown) => value === 'PRO' ? 'Pro (legacy)' : planName(value as Tier)
  const plan = auditPlanName(data.plan)
  const recorded = data.recordedTier && data.recordedTier !== data.plan ? ' ('+auditPlanName(data.recordedTier)+' record)' : ''
  const grant = grantName(data.grantType)
  return [plan+recorded, grant, typeof data.expiresAt==='string' ? 'Expires '+date(data.expiresAt) : ''].filter(Boolean).join(' · ')
}
function AuditLog({ api, revision }: { api: Api; revision: number }) {
  const [kind,setKind] = useState<'accounts'|'roles'>('accounts')
  const [page,setPage] = useState(1)
  const [log,setLog] = useState<Audit|null>(null)
  const [error,setError] = useState('')
  useEffect(()=>{
    let live=true; setLog(null); setError('')
    api('/platform/audit?'+new URLSearchParams({kind,page:String(page)})).then(data=>{if(live)setLog(data)}).catch(e=>{if(live)setError(e.message||'Could not load audit log.')})
    return ()=>{live=false}
  },[kind,page,revision])
  return <section className="panel admin-audit">
    <h2>Administrative audit log</h2>
    <div className="admin-tabs" aria-label="Audit log type">
      <button className={kind==='accounts'?'primary':'secondary'} onClick={()=>{setKind('accounts');setPage(1)}}>Accounts &amp; plans</button>
      <button className={kind==='roles'?'primary':'secondary'} onClick={()=>{setKind('roles');setPage(1)}}>Role changes</button>
    </div>
    {error ? <div className="error-banner" role="alert">{error}</div> : !log ? <p role="status">Loading audit log…</p> : <>
      {!log.events.length && <p>No changes recorded.</p>}
      {log.events.map(event=><article className="admin-audit-event" key={event.id}>
        <div className="admin-audit-heading"><strong>{event.action==='ROLE_CHANGED'?'Role changed':event.action==='ACCOUNT_STATUS_CHANGED'?'Account status changed':event.action==='PRICING_CHANGED'?'Pricing changed':'Subscription changed'}</strong><small>{dateTime(event.createdAt)}</small></div>
        <strong className="admin-wrap">{event.target}</strong>
        <div className="admin-audit-change"><span><small>Before</small>{auditValue(event.action,event.before)}</span><span><small>After</small>{auditValue(event.action,event.after)}</span></div>
        <small className="admin-wrap">Changed by {event.actor}</small>
      </article>)}
      <Pagination page={page} hasNext={log.hasNext} setPage={setPage}/>
    </>}
  </section>
}

export function Administration({ api, access }: { api: Api; access: PlatformAccess | null }) {
  const [directory, setDirectory] = useState<Directory | null>(null)
  const [stats,setStats] = useState<Stats|null>(null)
  const [statsError,setStatsError] = useState('')
  const [page, setPage] = useState(1)
  const [draft,setDraft] = useState<Filters>({...emptyFilters})
  const [filters,setFilters] = useState<Filters>({...emptyFilters})
  const [revision,setRevision] = useState(0)
  const [tab,setTab] = useState<'users'|'audit'|'pricing'>('users')
  const [selected,setSelected] = useState<string|null>(null)
  const [tier,setTier] = useState<Tier>('FREE')
  const [grantType,setGrantType] = useState<GrantType>('MANUAL')
  const [expiry,setExpiry] = useState(defaultExpiry)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const canView = Boolean(access?.permissions.viewUserDirectory)
  const canRoles = Boolean(access?.permissions.manageAdministratorRoles)
  const canAccounts = Boolean(access?.permissions.manageAccounts)
  const canSubscriptions = Boolean(access?.permissions.manageSubscriptions)
  const canAudit = Boolean(access?.permissions.viewAuditLog)
  const canPricing = access?.role === 'SITE_OWNER'
  useEffect(() => {
    let active = true
    if (!canView) { setStats(null); return }
    setStatsError('')
    api('/platform/stats').then(data=>{if(active)setStats(data)}).catch(e=>{if(active)setStatsError(e.message||'Could not load statistics.')})
    return ()=>{active=false}
  },[canView,revision])
  useEffect(() => {
    let active = true
    setDirectory(null)
    setError('')
    if (!canView) { setLoading(false); return }
    setLoading(true)
    const query=new URLSearchParams({page:String(page),...filters})
    api('/platform/users?'+query).then(data => { if (active) setDirectory(data) }).catch(e => { if (active) setError(e.message || 'Could not load the user directory.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [page, canView, filters, revision])
  const resetSelection = () => {setSelected(null);setNotice('');setError('')}
  const applyFilters = (event:FormEvent) => {event.preventDefault();resetSelection();setPage(1);setFilters({...draft})}
  const clearFilters = () => {resetSelection();setDraft({...emptyFilters});setFilters({...emptyFilters});setPage(1)}
  const mutate = async (user: UserRow, route: string, body: object, message: string) => {
    setBusy(user.id);setError('');setNotice('')
    try {
      await api('/platform/users/'+encodeURIComponent(user.id)+'/'+route,{method:'PATCH',body:JSON.stringify(body)})
      setSelected(null);setNotice(message);setRevision(r=>r+1)
    } catch(e) {setError(e instanceof Error?e.message:'Could not update the account.')}
    finally {setBusy('')}
  }
  const changeRole = (user: UserRow) => {
    if (!canRoles || user.demo || user.role === 'SITE_OWNER') return
    const role = user.role === 'ADMIN' ? 'USER' : 'ADMIN'
    if (!window.confirm((role === 'ADMIN' ? 'Grant Administrator access to ' : 'Remove Administrator access from ') + user.email + '?')) return
    void mutate(user,'role',{role},'Account role updated.')
  }
  const changeStatus = (user: UserRow) => {
    if (!canAccounts || user.role === 'SITE_OWNER') return
    const status = user.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'
    if (!window.confirm((status==='SUSPENDED'?'Suspend '+user.email+'? Existing sessions will be revoked. Financial records will be retained.':'Reactivate '+user.email+'? They will be able to sign in again.'))) return
    void mutate(user,'status',{status},status==='SUSPENDED'?'Account suspended.':'Account reactivated.')
  }
  const openPlan = (user: UserRow) => {
    setSelected(user.id);setTier(user.plan);setGrantType(user.grantType||'MANUAL')
    setExpiry(user.expiresAt && new Date(user.expiresAt)>new Date()?localDate(new Date(user.expiresAt)):defaultExpiry())
    setError('');setNotice('')
  }
  const savePlan = (event: FormEvent, user:UserRow) => {
    event.preventDefault()
    if (!canSubscriptions || user.providerManaged) return
    const end=tier==='FREE'?null:new Date(expiry+'T23:59:59.999')
    if (end && (!Number.isFinite(end.getTime()) || end<=new Date())) {setError('Choose a future expiry date.');return }
    const detail=tier==='FREE'?'Return '+user.email+' to Free?': 'Grant '+planName(tier)+' ('+grantName(grantType)+') to '+user.email+' until '+date(end!.toISOString())+'? No payment will be collected.'
    if (!window.confirm(detail)) return
    void mutate(user,'subscription',{tier,...(end?{grantType,expiresAt:end.toISOString()}: {})},'Subscription updated.')
  }
  if (!canView) return <section className="panel"><p role="status">Site administration access is required.</p></section>
  return <div className="administration-page">
    <section className="panel admin-overview">
      <div className="panel-heading"><div><h2>User overview</h2><p>Registered accounts, excluding the demo.</p></div><button className="secondary" disabled={Boolean(busy)} onClick={()=>setRevision(r=>r+1)}>Refresh</button></div>
      {statsError?<div className="error-banner" role="alert">{statsError}</div>:stats?<div className="admin-stats">
        {([['Total users',stats.total],['Active',stats.active],['Suspended',stats.suspended],['New in 30 days',stats.newLast30Days],['Free',stats.free],['Premium',stats.premium]] as const).map(([label,value])=><div key={label} className="admin-stat"><small>{label}</small><strong>{value}</strong></div>)}
      </div>:<p role="status">Loading statistics…</p>}
    </section>
    {(canAudit||canPricing)&&<div className="admin-tabs" aria-label="Administration views"><button className={tab==='users'?'primary':'secondary'} onClick={()=>setTab('users')}>Users</button>{canPricing&&<button className={tab==='pricing'?'primary':'secondary'} onClick={()=>setTab('pricing')}>Pricing Management</button>}{canAudit&&<button className={tab==='audit'?'primary':'secondary'} onClick={()=>setTab('audit')}>Audit log</button>}</div>}
    {tab==='pricing'&&canPricing?<PricingManagement api={api} onSaved={()=>setRevision(r=>r+1)}/>:tab==='audit'&&canAudit?<AuditLog api={api} revision={revision}/>:<section className="panel administration-panel">
      <div className="panel-heading"><div><h2>User directory</h2><p>Account roles and subscriptions. Financial workspace data is not exposed here.</p></div></div>
      <form className="admin-filters" onSubmit={applyFilters}>
        <label className="admin-search">Search email<input type="search" value={draft.search} maxLength={254} placeholder="Search by email" onChange={e=>setDraft(d=>({...d,search:e.target.value}))}/></label>
        <label>Role<select value={draft.role} onChange={e=>setDraft(d=>({...d,role:e.target.value}))}><option value="">All roles</option><option value="USER">Regular User</option><option value="ADMIN">Administrator</option><option value="SITE_OWNER">Site Owner</option></select></label>
        <label>Status<select value={draft.status} onChange={e=>setDraft(d=>({...d,status:e.target.value}))}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option></select></label>
        <label>Plan<select value={draft.plan} onChange={e=>setDraft(d=>({...d,plan:e.target.value}))}><option value="">All plans</option><option value="FREE">Free</option><option value="PREMIUM">Premium</option></select></label>
        <div className="admin-filter-actions"><button className="primary" disabled={Boolean(busy)}>Apply filters</button><button type="button" className="secondary" disabled={Boolean(busy)} onClick={clearFilters}>Clear</button></div>
      </form>
      {notice && <div className="success-banner" role="status">{notice}</div>}
      {error && <div className="error-banner" role="alert">{error}</div>}
      {loading ? <p role="status">Loading users…</p> : directory && <>
        <h3 className="results-heading">Results · {directory.total} {directory.total===1?'user':'users'}</h3>
        {directory.users.length === 0 && <p>No matching users.</p>}
        <div className="admin-users">{directory.users.map(user => <article key={user.id} className="admin-user">
          <div className="admin-user-detail"><strong>{user.email}</strong><small>Joined {date(user.createdAt)}</small><small>Last login: {user.lastLoginAt?dateTime(user.lastLoginAt):'Not recorded yet'}</small></div>
          <div className="admin-user-status">
            <span>{roleName(user.role)}{user.demo&&<> · Demo <small>· excluded from totals</small></>}</span>
            <span className={'admin-state '+(user.accountStatus==='SUSPENDED'?'suspended':'active')}>{statusName(user.accountStatus)}</span>
            <strong>{planName(user.plan)} plan{user.grantType&&user.plan!=='FREE'?' · '+grantName(user.grantType):''}</strong>
            {user.expiresAt&&<small>{user.plan==='FREE'?'Recorded period end':'Access expires'}: {date(user.expiresAt)}</small>}
            {user.providerManaged&&<small>{user.testMode?'Stripe test subscription (no real payments)':'Managed by billing provider'}</small>}
          </div>
          {(canRoles||canAccounts||canSubscriptions)&&<div className="admin-user-actions">
            {canSubscriptions&&!user.providerManaged&&<button className="secondary" disabled={Boolean(busy)} onClick={()=>selected===user.id?setSelected(null):openPlan(user)}>{selected===user.id?'Close plan editor':'Manage plan'}</button>}
            {canRoles&&!user.demo&&user.role!=='SITE_OWNER'&&<button className="secondary" disabled={Boolean(busy)} onClick={()=>changeRole(user)}>{user.role==='ADMIN'?'Remove administrator':'Make administrator'}</button>}
            {canAccounts&&user.role!=='SITE_OWNER'&&<button className={user.accountStatus==='ACTIVE'?'secondary admin-danger':'secondary'} disabled={Boolean(busy)} onClick={()=>changeStatus(user)}>{user.accountStatus==='ACTIVE'?'Suspend account':'Reactivate account'}</button>}
          </div>}
          {selected===user.id&&canSubscriptions&&!user.providerManaged&&<form className="admin-plan-form" onSubmit={e=>savePlan(e,user)}>
            <h3>Manage subscription</h3>
            <label>Plan<select aria-label="Subscription plan" value={tier} onChange={e=>setTier(e.target.value as Tier)}><option value="FREE">Free</option><option value="PREMIUM">Premium</option></select></label>
            {tier!=='FREE'&&<>
              <label>Access type<select aria-label="Access type" value={grantType} onChange={e=>setGrantType(e.target.value as GrantType)}><option value="MANUAL">Manual assignment</option><option value="COMPLIMENTARY">Complimentary</option></select></label>
              <label>Access through date<input aria-label="Access through date" type="date" required min={localDate(new Date())} value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
              <small>Access returns to Free after the selected day. This does not charge the user.</small>
            </>}
            <div className="admin-filter-actions"><button className="primary" disabled={Boolean(busy)}>{busy===user.id?'Saving…':'Save plan'}</button><button type="button" className="secondary" disabled={Boolean(busy)} onClick={()=>setSelected(null)}>Cancel</button></div>
          </form>}
        </article>)}</div>
        <Pagination page={page} hasNext={directory.hasNext} disabled={Boolean(busy)} setPage={n=>{resetSelection();setPage(n)}}/>
      </>}
    </section>}
  </div>
}
