const test=require('node:test')
const assert=require('node:assert/strict')
const {WorkspaceSharingService}=require('../dist/workspaces/workspace-sharing.service.js')
const {WorkspacesService}=require('../dist/workspaces/workspaces.service.js')
const {requireWorkspaceAccess}=require('../dist/workspaces/workspace-access.js')
const {ExpenseSchedulesService}=require('../dist/expense-schedules/expense-schedules.service.js')
const paid=tier=>({tier,status:'ACTIVE',currentPeriodEnd:new Date('2099-01-01'),cancelAtPeriodEnd:false})
function mock(){
 const users=Object.fromEntries(['owner','friend','other','admin','demo'].map(id=>[id,{id,email:id==='demo'?'demo@targetmoney.test':id+'@example.com',accountStatus:'ACTIVE',sessionVersion:0,subscription:id==='owner'?paid('PREMIUM'):null}]))
 const spaces=[{id:'family',name:'Family',type:'PERSONAL'}]
 const members=[{id:'m-owner',workspaceId:'family',userId:'owner',role:'OWNER'},{id:'m-admin',workspaceId:'family',userId:'admin',role:'ADMIN'}]
 const invites=[]
 const has=(r,w)=>Object.entries(w||{}).every(([k,v])=>k==='user'?has(users[r.userId],v):k==='OR'?v.some(a=>has(r,a)):v&&typeof v==='object'?'gt'in v?r[k]>v.gt:'equals'in v?String(r[k]).toLowerCase()===String(v.equals).toLowerCase():has(r[k],v):r[k]===v)
 const match=(r,w)=>has(r,w)
 const db={
  user:{findUnique:async({where})=>users[where.id]||null},
  workspace:{
   findUnique:async({where,select})=>{const ws=spaces.find(s=>s.id===where.id);return ws?{...ws,members:members.filter(m=>m.workspaceId===ws.id&&match(m,select?.members?.where)).map(m=>({...m,user:users[m.userId]}))}:null},
   findMany:async({where,include})=>spaces.filter(s=>members.some(m=>m.workspaceId===s.id&&match(m,where.members.some))).map(s=>({...s,members:members.filter(m=>m.workspaceId===s.id&&match(m,include.members.where)).map(m=>({...m,user:users[m.userId]}))})),
   count:async({where})=>spaces.filter(s=>s.type===where.type&&members.some(m=>m.workspaceId===s.id&&match(m,where.members.some))).length,
   create:async({data})=>{const ws={id:'w'+spaces.length,name:data.name,type:data.type};spaces.push(ws);members.push({id:'m'+members.length,workspaceId:ws.id,...data.members.create});return ws}
  },
  workspaceMember:{
   findFirst:async({where})=>members.find(r=>match(r,where))||null,
   findUnique:async({where})=>members.find(r=>match(r,where.workspaceId_userId))||null,
   findMany:async({where})=>members.filter(r=>match(r,where)).map(r=>({...r,user:users[r.userId]})),
   create:async({data})=>{const r={id:'m'+members.length,...data};members.push(r);return r},
   updateMany:async({where,data})=>{let count=0;for(const r of members)if(match(r,where)){Object.assign(r,data);count++}return{count}},
   deleteMany:async({where})=>{let count=0;for(let i=members.length-1;i>=0;i--)if(match(members[i],where)){members.splice(i,1);count++}return{count}}
  },
  workspaceInvitation:{
   findFirst:async({where})=>invites.find(r=>match(r,where))||null,
   findMany:async({where})=>invites.filter(r=>match(r,where)).map(r=>({...r,workspace:spaces.find(s=>s.id===r.workspaceId)})),
   count:async({where})=>invites.filter(r=>match(r,where)).length,
   create:async({data})=>{const r={id:'i'+invites.length,status:'PENDING',createdAt:new Date(),...data};invites.push(r);return r},
   updateMany:async({where,data})=>{let count=0;for(const r of invites)if(match(r,where)){Object.assign(r,data);count++}return{count}}
  },
  account:{findMany:async()=>[]},
  $transaction:async fn=>fn(db)
 }
 return {db,users,spaces,members,invites}
}
test('family invitations belong to the verified recipient, accept once, and grant only the assigned workspace role',async()=>{
 const {db}=mock(),s=new WorkspaceSharingService(db)
 const i=await s.invite('family','owner',' FRIEND@example.com ','VIEWER')
 assert.equal(i.email,'friend@example.com')
 assert.deepEqual(await s.incoming('other'),[])
 await assert.rejects(s.respond('other',i.id,'ACCEPT'),/no longer available/)
 assert.equal((await s.incoming('friend')).length,1)
 await assert.rejects(s.invite('family','owner','friend@example.com','EDITOR'),/active invitation/)
 await s.respond('friend',i.id,'ACCEPT')
 await assert.rejects(s.respond('friend',i.id,'ACCEPT'),/no longer available/)
 const a=await requireWorkspaceAccess(db,'family','friend')
 assert.equal(a.role,'VIEWER');assert.equal(a.canEdit,false)
 assert.deepEqual((await s.details('family','friend')).members,[])
 assert.equal((await new WorkspacesService(db).listForUser('friend')).length,1)
 await s.updateMember('family','owner',a.memberId,'EDITOR')
 assert.equal((await requireWorkspaceAccess(db,'family','friend')).canEdit,true)
 await s.removeMember('family','owner',a.memberId)
 await assert.rejects(requireWorkspaceAccess(db,'family','friend'),/do not have access/)
})
test('invalid invitations and insufficient plans/roles never grant access',async()=>{
 const {db,users,invites}=mock(),s=new WorkspaceSharingService(db)
 await assert.rejects(s.invite('family','admin','friend@example.com','ADMIN'),/cannot manage/)
 await assert.rejects(s.invite('family','owner','friend@example.com','OWNER'),/Choose Administrator/)
 await assert.rejects(s.invite('family','owner','demo@targetmoney.test','VIEWER'),/demo/)
 await assert.rejects(s.removeMember('family','admin','m-owner'),/cannot manage/)
 const i=await s.invite('family','admin','friend@example.com','EDITOR')
 await s.revoke('family','owner',i.id)
 await assert.rejects(s.respond('friend',i.id,'ACCEPT'),/no longer available/)
 const expired=await s.invite('family','owner','friend@example.com','VIEWER')
 expired.expiresAt=new Date('2000-01-01')
 await assert.rejects(s.respond('friend',expired.id,'ACCEPT'),/no longer available/)
 const next=await s.invite('family','owner','friend@example.com','VIEWER')
 await s.respond('friend',next.id,'ACCEPT')
 users.owner.subscription=null
 await assert.rejects(requireWorkspaceAccess(db,'family','friend'),/do not have access/)
 assert.equal((await requireWorkspaceAccess(db,'family','owner')).sharingEnabled,false)
 await assert.rejects(s.invite('family','owner','other@example.com','VIEWER'),/subscription/)
 assert.equal((await new WorkspacesService(db).listForUser('friend')).length,0)
})
test('Free one personal, Premium unlimited personal and exactly one business; membership does not consume ownership allowance',async()=>{
 const {db,users}=mock(),s=new WorkspacesService(db)
 const i=await new WorkspaceSharingService(db).invite('family','owner','friend@example.com','VIEWER')
 await new WorkspaceSharingService(db).respond('friend',i.id,'ACCEPT')
 await s.create({userId:'friend',name:'Mine'})
 await assert.rejects(s.create({userId:'friend',name:'Second'}),/workspace limit/)
 await assert.rejects(s.create({userId:'friend',name:'Business',type:'BUSINESS'}),/Premium subscription/)
 await s.create({userId:'owner',name:'Two'})
 await s.create({userId:'owner',name:'Three'})
 await s.create({userId:'owner',name:'Four'})
 await s.create({userId:'owner',name:'Five'})
 const business=await s.create({userId:'owner',name:'Business',type:'BUSINESS'})
 const sharing=new WorkspaceSharingService(db)
 const businessInvite=await sharing.invite(business.id,'owner','friend@example.com','EDITOR')
 await sharing.respond('friend',businessInvite.id,'ACCEPT')
 const access=await requireWorkspaceAccess(db,business.id,'friend')
 assert.equal(access.ownerTier,'PREMIUM');assert.equal(access.canEdit,true);assert.equal(access.sharingEnabled,true)
 // Existing Pro grants retain the same access and limits without changing expiry.
 users.owner.subscription=paid('PRO')
 assert.equal((await requireWorkspaceAccess(db,business.id,'friend')).ownerTier,'PREMIUM')
 await s.create({userId:'owner',name:'Six'})

 await assert.rejects(s.create({userId:'owner',name:'Second Business',type:'BUSINESS'}),/workspace limit/)
 users.owner.subscription.currentPeriodEnd=new Date('2000-01-01')
 assert.equal((await requireWorkspaceAccess(db,business.id,'owner')).ownerTier,'FREE')
 await assert.rejects(requireWorkspaceAccess(db,business.id,'friend'),/do not have access/)
 await assert.rejects(s.create({userId:'owner',name:'New personal'}),/workspace limit/)
})
test('Viewer reading recurring expenses does not generate records',async()=>{
 const prisma={workspaceMember:{findUnique:async()=>({role:'VIEWER'})},expenseSchedule:{findMany:async()=>[{id:'active',isActive:true,transactions:[]}]},$transaction:async()=>{throw Error('unexpected write')}}
 const rows=await new ExpenseSchedulesService(prisma).list('family','friend')
 assert.equal(rows.length,1)
})
test('HTTP layer denies all Viewer writes, nonmember reads and Editor settings changes',async()=>{
 const {Test}=require('@nestjs/testing')
 const {JwtService}=require('@nestjs/jwt')
 const {AppModule}=require('../dist/app.module.js')
 const {PrismaService}=require('../dist/prisma/prisma.service.js')
 const {db,members}=mock()
 members.push({id:'m-view',workspaceId:'family',userId:'friend',role:'VIEWER'})
 const moduleRef=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(PrismaService).useValue(db).compile()
 const app=moduleRef.createNestApplication({logger:false})
 app.setGlobalPrefix('api');await app.listen(0,'127.0.0.1')
 try{
 const base=(await app.getUrl())+'/api/workspaces/family'
 const jwt=moduleRef.get(JwtService)
 const request=(user,path,method='GET')=>fetch(base+path,{method,headers:{Authorization:'Bearer '+jwt.sign({sub:user,version:0}), 'Content-Type':'application/json'},...(method==='GET'?{}:{body:'{}'})})
 assert.equal((await request('friend','/accounts')).status,200)
 assert.equal((await request('other','/accounts')).status,403)
 const paths=[['POST','/accounts'],['PATCH','/accounts/a'],['PATCH','/accounts/a/archive'],['PATCH','/accounts/a/restore'],['POST','/transactions'],['POST','/transactions/t/payments'],['POST','/loans'],['POST','/loans/l/schedule'],['POST','/loans/l/repayments'],['POST','/loans/l/reconcile/t'],['PATCH','/currency/settings'],['POST','/currency/rates'],['DELETE','/currency/rates/r'],['POST','/expense-schedules'],['PATCH','/expense-schedules/s'],['POST','/tasks'],['PATCH','/tasks/t'],['POST','/pay-rates'],['PATCH','/pay-rates/r'],['POST','/budgets'],['PATCH','/budgets/b'],['POST','/targets'],['PATCH','/targets/t'],['PATCH','/settings'],['POST','/members/invitations'],['DELETE','/members/m-owner']]
 for(const [method,path] of paths)assert.equal((await request('friend',path,method)).status,403,method+' '+path)
 members.find(m=>m.userId==='friend').role='EDITOR'
 assert.equal((await request('friend','/settings','PATCH')).status,403)
 assert.equal((await request('friend','/currency/settings','PATCH')).status,403)
 assert.equal((await request('friend','/members/invitations','POST')).status,403)
 }finally{await app.close()}
})
