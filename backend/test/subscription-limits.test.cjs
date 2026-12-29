const test=require('node:test')
const assert=require('node:assert/strict')
const {AccountsService}=require('../dist/accounts/accounts.service.js')
const {ReportsService}=require('../dist/reports/reports.service.js')
const {WorkspacesService}=require('../dist/workspaces/workspaces.service.js')
const paid=tier=>({tier,status:'ACTIVE',currentPeriodEnd:new Date('2099-01-01'),cancelAtPeriodEnd:false})
function fixture(){
 const users=Object.fromEntries(['free','paid','viewer','outsider'].map(id=>[id,{id,email:id+'@example.com',accountStatus:'ACTIVE',sessionVersion:0,subscription:id==='paid'?paid('PREMIUM'):null}]))
 const spaces={mine:['free','OWNER'],old:['free','OWNER'],family:['paid','OWNER','free','EDITOR','viewer','VIEWER']}
 const members=id=>Object.entries(spaces).flatMap(([workspaceId,pairs])=>pairs.flatMap((userId,i)=>i%2===0?[{id:workspaceId+'-'+userId,workspaceId,userId,role:pairs[i+1],user:users[userId]}]:[])).filter(m=>!id||m.workspaceId===id)
 const rows=[{id:'a',workspaceId:'mine',isArchived:false},{id:'b',workspaceId:'mine',isArchived:false},{id:'c',workspaceId:'old',isArchived:false},{id:'archive',workspaceId:'mine',isArchived:true},...Array.from({length:4},(_,i)=>({id:'f'+i,workspaceId:'family',isArchived:false}))]
 const match=(r,w)=>Object.entries(w).every(([k,v])=>r[k]===v)
 const db={
  user:{findUnique:async({where})=>users[where.id]||null},
  workspace:{findUnique:async({where})=>spaces[where.id]?{id:where.id,type:'PERSONAL',name:where.id,defaultCurrency:'AUD',reportingCurrency:'AUD',conversionMode:'HISTORICAL',members:members(where.id)}:null},
  workspaceMember:{findUnique:async({where})=>members().find(m=>match(m,where.workspaceId_userId))||null},
  account:{
   count:async({where})=>{assert.equal(where.isArchived,false);assert.equal(where.workspace.members.some.role,'OWNER');return rows.filter(r=>!r.isArchived&&members(r.workspaceId).some(m=>match(m,where.workspace.members.some))).length},
   findMany:async({where})=>rows.filter(r=>match(r,where)),
   findFirst:async({where})=>rows.find(r=>match(r,where))||null,
   create:async({data})=>{const row={id:'new'+rows.length,isArchived:false,...data};rows.push(row);return row},
   update:async({where,data})=>{const row=rows.find(r=>r.id===where.id);Object.assign(row,data);return row}
  },
  transaction:{findMany:async()=>[]},workTask:{findMany:async()=>[]},loan:{findMany:async()=>[]},
  $transaction:async(fn,options)=>{assert.equal(options.isolationLevel,'Serializable');return fn(db)}
 }
 return{db,rows,users}
}
const limit=e=>e.getStatus()===403&&e.getResponse().code==='PLAN_LIMIT'
const long=['2026-01-01T00:00:00Z','2026-12-31T23:59:59.999Z']
const short=['2026-12-01T00:00:00Z','2026-12-31T23:59:59.999Z']
test('Free account cap spans owned workspaces; archiving frees a slot and history is retained',async()=>{
 const {db,rows}=fixture(),s=new AccountsService(db)
 assert.equal((await new WorkspacesService(db).getForUser('mine','free')).activeAccountsUsed,3)
 await assert.rejects(s.create('mine','free',{name:'Fourth'}),limit)
 await assert.rejects(s.restore('mine','archive','free'),limit)
 await s.archive('old','c','free')
 assert.equal((await s.restore('mine','archive','free')).isArchived,false)
 assert.equal(rows.find(r=>r.id==='c').isArchived,true)
 await assert.rejects(s.create('old','free',{name:'Fourth'}),limit)
 assert.equal((await s.restore('mine','a','free')).id,'a')
 await s.archive('mine','a','free')
 assert.equal((await s.create('mine','free',{name:'New'})).name,'New')
})
test('Paid accounts unlimited; invited Free editors use owner plan; downgrade retains existing records',async()=>{
 const {db,users}=fixture(),s=new AccountsService(db)
 await s.create('family','free',{name:'Shared'})
 await s.create('family','paid',{name:'Paid'})
 assert.equal((await new WorkspacesService(db).getForUser('mine','free')).activeAccountsUsed,3)
 await assert.rejects(s.create('family','viewer',{name:'No'}),/read-only/)
 await assert.rejects(s.restore('family','f0','viewer'),/read-only/)
 await assert.rejects(s.create('family','outsider',{name:'No'}),/access/)
 users.paid.subscription.currentPeriodEnd=new Date('2000-01-01')
 assert.equal((await s.list('family','paid')).length,6)
 await assert.rejects(s.create('family','paid',{name:'No'}),limit)
 await assert.rejects(s.create('family','free',{name:'No'}),/access/)
})
test('Free report date cap and export gate; paid reporting follows owner and expiry',async()=>{
 const {db,users}=fixture(),s=new ReportsService(db)
 assert.equal((await s.summary('mine','free',...short)).reportingCurrency,'AUD')
 await assert.rejects(s.summary('mine','free',...long),limit)
 await assert.rejects(s.summary('mine','free',...short,true),limit)
 await assert.rejects(s.summary('mine','free','invalid',short[1]),/valid report date/)
 assert.equal((await s.summary('family','free',...long)).reportingCurrency,'AUD')
 assert.equal((await s.summary('family','viewer',...long,true)).reportingCurrency,'AUD')
 // Legacy Pro is treated exactly as Premium, including exports.
 users.paid.subscription=paid('PRO')
 assert.equal((await s.summary('family','paid',...long,true)).reportingCurrency,'AUD')
 users.paid.subscription.currentPeriodEnd=new Date('2000-01-01')
 await assert.rejects(s.summary('family','paid',...long,true),limit)
 await assert.rejects(s.summary('family','viewer',...short),/access/)
})
test('HTTP API enforces plan limits and returns structured 403, not workspace denial',async()=>{
 const {Test}=require('@nestjs/testing'),{JwtService}=require('@nestjs/jwt')
 const {AppModule}=require('../dist/app.module.js'),{PrismaService}=require('../dist/prisma/prisma.service.js')
 const {db}=fixture()
 const mod=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(PrismaService).useValue(db).compile()
 const app=mod.createNestApplication({logger:false});app.setGlobalPrefix('api');await app.listen(0,'127.0.0.1')
 try{
  const base=(await app.getUrl())+'/api/workspaces/'
  const jwt=mod.get(JwtService),query=(from,to)=>'?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to)
  const req=(user,path,method='GET',data)=>fetch(base+path,{method,headers:{...(user?{Authorization:'Bearer '+jwt.sign({sub:user,version:0})}:{}),'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})})
  assert.equal((await req(null,'mine/reports/export')).status,401)
  assert.equal((await req('free','mine/reports'+query(...short))).status,200)
  for(const r of [await req('free','mine/reports'+query(...long)),await req('free','mine/reports/export'+query(...short)),await req('free','mine/accounts','POST',{name:'Fourth'}),await req('free','mine/accounts/archive/restore','PATCH')]){
   assert.equal(r.status,403);assert.equal((await r.json()).code,'PLAN_LIMIT')
  }
  assert.equal((await req('viewer','family/reports/export'+query(...long))).status,200)
  assert.equal((await req('outsider','family/reports/export'+query(...long))).status,403)
 }finally{await app.close()}
})
