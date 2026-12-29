import { useEffect, useState } from 'react'

export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER'
export type WorkspaceAccess = { role: WorkspaceRole; memberId: string; canManage: boolean; canEdit: boolean; sharingEnabled: boolean; ownerTier?: 'FREE'|'PREMIUM'|'PRO'; finance?: {activeAccounts:number|null; reportDays:number|null; exportReports:boolean} }
export const roleName = (role: WorkspaceRole) => ({OWNER:'Owner', ADMIN:'Administrator', EDITOR:'Editor', VIEWER:'Viewer'}[role])
type Api = (path: string, init?: RequestInit) => Promise<any>
type Invitation = {id:string; workspaceId:string; name:string; type:string; email:string; role:WorkspaceRole; expiresAt:string}
type Member = {id:string; email:string; role:WorkspaceRole; accountStatus:string}
type Details = WorkspaceAccess & {members:Member[]; invitations:Invitation[]}
const date = (value:string) => new Date(value).toLocaleDateString('en-AU')
export default function WorkspaceSharing({api, workspace, onAccept}:{api:Api; workspace?:{id:string;name:string;type:string}; onAccept:(id:string)=>void}) {
  const [incoming,setIncoming]=useState<Invitation[]>([])
  const [details,setDetails]=useState<Details|null>(null)
  const [email,setEmail]=useState(''), [role,setRole]=useState<WorkspaceRole>('EDITOR')
  const [error,setError]=useState(''), [notice,setNotice]=useState(''), [busy,setBusy]=useState(false), [loading,setLoading]=useState(true)
  const root=workspace ? '/workspaces/'+workspace.id+'/members' : ''
  async function refresh() {
    const [invitations,membership]=await Promise.all([api('/workspace-invitations'),root?api(root):Promise.resolve(null)])
    setIncoming(invitations);setDetails(membership)
  }
  useEffect(()=>{setLoading(true);refresh().catch(e=>setError(e.message)).finally(()=>setLoading(false))},[root])
  async function act(action:()=>Promise<any>, message:string) {
    setBusy(true);setError('');setNotice('')
    try {await action();await refresh();setNotice(message)} catch(e){setError(e instanceof Error?e.message:'Request failed')} finally {setBusy(false)}
  }
  const allowed=(target:WorkspaceRole)=>details?.role==='OWNER'?target!=='OWNER':details?.role==='ADMIN'&&['EDITOR','VIEWER'].includes(target)
  const choices=details?.role==='OWNER'?['ADMIN','EDITOR','VIEWER'] as const:['EDITOR','VIEWER'] as const
  const request=(path:string,method:string,body?:object)=>api(path,{method,...(body?{body:JSON.stringify(body)}:{})})
  return <div className="sharing-page">
    {error&&<div className="error-banner" role="alert">{error}</div>}
    {notice&&<div className="success-banner" role="status">{notice}</div>}
    <section className="panel"><div className="panel-heading"><div><h2>Invitations for you</h2><p>Invitations appear here when sent to your account email.</p></div><button className="secondary" disabled={busy} onClick={()=>void act(async()=>{},'Invitations refreshed.')}>Refresh</button></div>
      {loading?<p>Loading invitations…</p>:incoming.length?incoming.map(inv=><div className="sharing-row" key={inv.id}><strong>{inv.name}</strong><span>{inv.type==='BUSINESS'?'Business':'Personal'} · {roleName(inv.role)}</span><small>Expires {date(inv.expiresAt)}</small><div className="sharing-actions"><button className="primary" disabled={busy} onClick={()=>void act(async()=>{const result=await request('/workspace-invitations/'+inv.id+'/respond','POST',{decision:'ACCEPT'});onAccept(result.workspaceId)},'Invitation accepted.')}>Accept</button><button className="secondary" disabled={busy} onClick={()=>void act(()=>request('/workspace-invitations/'+inv.id+'/respond','POST',{decision:'DECLINE'}),'Invitation declined.')}>Decline</button></div></div>):<p>No pending invitations.</p>}
    </section>
    {workspace&&details&&<section className="panel"><h2>{workspace.name}</h2><p>Your workspace role: <strong>{roleName(details.role)}</strong></p>
      {!details.sharingEnabled&&<p className="sharing-note">{workspace.type==='BUSINESS'?'Business sharing requires an active Pro subscription.':'Family sharing requires an active Premium or Pro subscription.'} Demo workspaces cannot be shared.</p>}
      {details.canManage&&<>
        {details.sharingEnabled&&<form className="sharing-form" onSubmit={e=>{e.preventDefault();void act(async()=>{await request(root+'/invitations','POST',{email,role});setEmail('')},'Invitation saved. Ask the recipient to sign in with this email and open Manage members. No invitation email has been sent.')}}><h3>Invite a member</h3><label>Email address<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="family@example.com"/></label><label>Workspace role<select value={role} onChange={e=>setRole(e.target.value as WorkspaceRole)}>{choices.map(r=><option key={r} value={r}>{roleName(r)}</option>)}</select></label><p className="sharing-note">Administrators manage members and settings. Editors can change financial records. Viewers can only read them. Invitations expire after 7 days.</p><button className="primary" disabled={busy||!email.trim()}>Create invitation</button></form>}
        <h3>Members</h3>
        {details.members.map(member=><div className="sharing-row" key={member.id}><strong>{member.email}</strong><span>{roleName(member.role)} {member.id===details.memberId?'· You':''}{member.accountStatus!=='ACTIVE'?' · Suspended':''}</span>{member.id!==details.memberId&&allowed(member.role)&&<div className="sharing-actions">{details.sharingEnabled&&<select aria-label={'Role for '+member.email} disabled={busy} value={member.role} onChange={e=>{const next=e.target.value;if(window.confirm('Change workspace role to '+roleName(next as WorkspaceRole)+'?'))void act(()=>request(root+'/'+member.id,'PATCH',{role:next}),'Member role updated.')}}>{choices.map(r=><option key={r} value={r}>{roleName(r)}</option>)}</select>}<button className="secondary" disabled={busy} onClick={()=>{if(window.confirm('Remove this member from the workspace?'))void act(()=>request(root+'/'+member.id,'DELETE'),'Member removed.')}}>Remove</button></div>}</div>)}
        <h3>Pending invitations</h3>
        {details.invitations.length?details.invitations.map(inv=><div className="sharing-row" key={inv.id}><strong>{inv.email}</strong><span>{roleName(inv.role)} · Expires {date(inv.expiresAt)}</span>{allowed(inv.role)&&<button className="secondary" disabled={busy} onClick={()=>void act(()=>request(root+'/invitations/'+inv.id,'DELETE'),'Invitation revoked.')}>Revoke</button>}</div>):<p>No pending invitations.</p>}
      </>}
    </section>}
  </div>
}
