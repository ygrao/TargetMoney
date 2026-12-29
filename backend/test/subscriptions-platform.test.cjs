const test = require('node:test')
const assert = require('node:assert/strict')
const { planCatalog, effectiveTier, planEntitlements, subscriptionView, workspaceLimits, financeLimits } = require('../dist/subscriptions/plans.js')
const { SubscriptionsService } = require('../dist/subscriptions/subscriptions.service.js')
const { effectivePlatformRole, platformPermissions } = require('../dist/platform/platform-roles.js')
const { PlatformService, subscriptionChange, planFilter } = require('../dist/platform/platform.service.js')
const future = new Date('2099-01-01T00:00:00Z')
const past = new Date('2000-01-01T00:00:00Z')
const record = (tier, status = 'ACTIVE', end = future, cancelAtPeriodEnd = false) =>
  ({ tier, status, currentPeriodEnd: end, cancelAtPeriodEnd, testMode: false })
const roleAccount = (id, email, platformRole = 'USER') => ({ id, email, platformRole, accountStatus:'ACTIVE', lastLoginAt:null })

test('two approved tiers, no invented paid prices, Premium inherits business/team access', () => {
  assert.deepEqual(planCatalog.map(p => p.tier), ['FREE','PREMIUM'])
  assert.equal(planCatalog[0].price.amountMinor, 0)
  assert.equal(planCatalog[1].price, null)
  assert.deepEqual(planEntitlements('FREE'),{personalMoneyManagement:true,workspaceSharing:false,businessWorkspaces:false,teamAccess:false})
  assert.deepEqual(planEntitlements('PREMIUM'),{personalMoneyManagement:true,workspaceSharing:true,businessWorkspaces:true,teamAccess:true})
  assert.deepEqual(workspaceLimits('FREE'),{personal:1,business:0})
  assert.deepEqual(workspaceLimits('PREMIUM'),{personal:null,business:1})
  assert.deepEqual(financeLimits('FREE'),{activeAccounts:3,reportDays:31,exportReports:false})
  assert.deepEqual(financeLimits('PREMIUM'),{activeAccounts:null,reportDays:null,exportReports:true})
})

test('default Free, active or trialing paid access only with unexpired period, cancels at period end', () => {
  assert.equal(effectiveTier(null),'FREE')
  assert.equal(effectiveTier(record('PRO')),'PREMIUM')
  assert.equal(effectiveTier(record('PREMIUM','TRIALING')),'PREMIUM')
  assert.equal(effectiveTier(record('PRO','ACTIVE',future,true)),'PREMIUM')
  assert.equal(effectiveTier(record('PRO','ACTIVE',past,true)),'FREE')
  assert.equal(effectiveTier(record('PRO','ACTIVE',null)),'FREE')
  for(const status of ['INCOMPLETE','PAST_DUE','UNPAID','CANCELED','PAUSED']) assert.equal(effectiveTier(record('PRO',status)),'FREE')
  const expired=subscriptionView(record('PRO','ACTIVE',past))
  assert.equal(expired.tier,'FREE')
  assert.equal(expired.entitlements.teamAccess,false)
  assert.equal(expired.paidRecord.tier,'PREMIUM')
})

test('read-only subscription view only reads authenticated account and no provider identifiers',async()=>{
  const prisma={user:{findUnique:async({where,select})=>{
    assert.equal(where.id,'authenticated-user')
    assert.equal(select.subscription,true)
    assert.deepEqual(Object.keys(select).sort(),['accountStatus','email','id','platformRole','subscription'])
    return {subscription:null}
  }},subscriptionPricing:{findUnique:async()=>null}}
  const service=new SubscriptionsService(prisma)
  const result=await service.getForUser('authenticated-user')
  assert.equal(result.current.tier,'FREE');assert.equal(result.billingAvailable,false);assert.equal(result.restrictionsActive,true);assert.deepEqual(result.pricing.offers.map(o=>o.amountMinor),[1200]);assert.deepEqual(result.current.financeLimits,{activeAccounts:3,reportDays:31,exportReports:false})
  await assert.rejects(new SubscriptionsService({user:{findUnique:async()=>null}}).getForUser('unknown'),/Unauthorized/)
})

test('explicit site-owner ID only; paid tiers cannot grant platform roles and demo is never elevated',()=>{
  assert.equal(effectivePlatformRole(roleAccount('regular','person@example.com'),''),'USER')
  assert.equal(effectivePlatformRole({...roleAccount('regular','person@example.com'),subscription:record('PRO')},'owner'),'USER')
  assert.equal(effectivePlatformRole(roleAccount('owner','owner@example.com'),'owner'),'SITE_OWNER')
  assert.equal(effectivePlatformRole(roleAccount('demo','demo@targetmoney.test','ADMIN'),'demo'),'USER')
  assert.equal(effectivePlatformRole(roleAccount('admin','admin@example.com','ADMIN'),'owner'),'ADMIN')
  assert.deepEqual(platformPermissions('USER'),{viewUserDirectory:false,manageAdministratorRoles:false,manageAccounts:false,manageSubscriptions:false,viewAuditLog:false})
  assert.deepEqual(platformPermissions('ADMIN'),{viewUserDirectory:true,manageAdministratorRoles:false,manageAccounts:false,manageSubscriptions:false,viewAuditLog:false})
  assert.deepEqual(platformPermissions('SITE_OWNER'),{viewUserDirectory:true,manageAdministratorRoles:true,manageAccounts:true,manageSubscriptions:true,viewAuditLog:true})
})

// Evaluate the subset of Prisma predicates emitted by the service against fixtures.
function matches(row, where = {}) {
  return Object.entries(where).every(([key,v])=>{
    if(key==='AND')return v.every(filter=>matches(row,filter))
    if(key==='OR')return v.some(filter=>matches(row,filter))
    if(key==='NOT')return !matches(row,v)
    const field=row[key]??null
    if(v===null||typeof v!=='object'||v instanceof Date)return field===v
    if('is' in v)return v.is===null?field===null:field!==null&&matches(field,v.is)
    if('in' in v)return v.in.includes(field)
    if('notIn' in v)return !v.notIn.includes(field)
    if('equals' in v)return v.mode==='insensitive'?String(field).toLowerCase()===v.equals.toLowerCase():field===v.equals
    if('contains' in v)return String(field).toLowerCase().includes(v.contains.toLowerCase())
    if('gte' in v)return field!==null&&field>=v.gte
    if('gt' in v)return field!==null&&field>v.gt
    if('lte' in v)return field!==null&&field<=v.lte
    throw new Error('unhandled predicate: '+key)
  })
}
function mockPrisma() {
  const users = new Map([
    ['owner',{...roleAccount('owner','owner@example.com'),subscription:null,createdAt:past,sessionVersion:0}],
    ['admin',{...roleAccount('admin','admin@example.com','ADMIN'),subscription:null,createdAt:past,sessionVersion:0}],
    ['regular',{...roleAccount('regular','regular@example.com'),subscription:record('PRO'),createdAt:past,sessionVersion:0}],
    ['demo',{...roleAccount('demo','demo@targetmoney.test'),subscription:null,createdAt:past,sessionVersion:0}],
  ])
  const audit=[], events=[]
  let directoryCalls=0
  const prisma={
    subscriptionPricing:{findUnique:async()=>null},
    user:{
      findUnique:async({where})=>users.get(where.id)||null,
      upsert:async({where})=>{assert.equal(where.email,'demo@targetmoney.test');return users.get('demo')},
      count:async({where})=>[...users.values()].filter(u=>matches(u,where)).length,
      findMany:async({select,where,skip=0,take})=>{
        if(select.subscription){
          directoryCalls++
          assert.deepEqual(Object.keys(select).sort(),['accountStatus','createdAt','email','id','lastLoginAt','platformRole','stripeTestCheckout','subscription'])
          assert.equal(take,26)
        }else assert.deepEqual(Object.keys(select).sort(),['email','id'])
        const rows=[...users.values()].filter(u=>matches(u,where))
        return take?rows.slice(skip,skip+take):rows
      },
      updateMany:async({where,data})=>{
        const user=users.get(where.id)
        if(!user||!matches(user,where))return {count:0}
        for(const [key,value] of Object.entries(data))user[key]=value&&typeof value==='object'&&'increment' in value?user[key]+value.increment:value
        return {count:1}
      },
    },
    workspace:{findFirst:async()=>({id:'demo-workspace'})},
    subscription:{upsert:async({where,create,update})=>{
      const u=users.get(where.userId)
      u.subscription={testMode:false,userId:where.userId,...(u.subscription||{}),...(u.subscription?update:create)}
      return u.subscription
    }},
    platformRoleChange:{create:async({data})=>audit.push(data),findMany:async()=>audit.map((r,i)=>({...r,id:'role'+i,createdAt:past}))},
    platformAuditEvent:{create:async({data})=>events.push(data),findMany:async()=>events.map((r,i)=>({...r,id:'event'+i,createdAt:past}))},
    $transaction:fn=>fn(prisma),
  }
  return {users,audit,events,prisma,calls:()=>directoryCalls}
}

test('directory deny by default; administrator sees minimal account metadata, not credentials or finance data',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,calls}=mockPrisma()
  const service=new PlatformService(prisma)
  await assert.rejects(service.directory('regular'),/administration access/)
  await assert.rejects(service.directory('demo'),/administration access/)
  assert.equal(calls(),0)
  const list=await service.directory('admin')
  assert.deepEqual(Object.keys(list.users[0]).sort(),['accountStatus','createdAt','demo','email','expiresAt','grantType','id','lastLoginAt','plan','providerManaged','recordedTier','role','status','testMode'])
  assert.equal(list.users.find(u=>u.id==='regular').plan,'PREMIUM')
  assert.equal(list.users.find(u=>u.id==='regular').recordedTier,'PREMIUM')
  assert.equal(list.users.find(u=>u.id==='regular').role,'USER')
  await assert.rejects(service.directory('owner','0'),/Invalid page/)
})

test('only explicit Site Owner can grant and revoke Admin, with audit; owner/demo unchangeable',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,audit}=mockPrisma()
  const service=new PlatformService(prisma)
  await assert.rejects(service.changeRole('regular','regular','ADMIN'),/Only the Site Owner/)
  await assert.rejects(service.changeRole('admin','regular','ADMIN'),/Only the Site Owner/)
  await assert.rejects(service.changeRole('owner','regular','SITE_OWNER'),/Choose Regular User/)
  await assert.rejects(service.changeRole('owner','owner','USER'),/cannot be changed/)
  await assert.rejects(service.changeRole('owner','demo','ADMIN'),/cannot be changed/)
  assert.equal(audit.length,0)
  assert.equal((await service.changeRole('owner','regular','ADMIN')).role,'ADMIN')
  assert.equal((await service.me('regular')).role,'ADMIN')
  assert.equal((await service.directory('regular')).users.length,4)
  assert.deepEqual(audit[0],{actorId:'owner',targetId:'regular',previousRole:'USER',newRole:'ADMIN'})
  assert.equal((await service.changeRole('owner','regular','USER')).role,'USER')
  assert.equal(audit.length,2)
  await assert.rejects(service.directory('regular'),/administration access/)
})

test('HTTP plan and platform endpoints require JWT; caller cannot spoof IDs or self upgrade',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {Test}=require('@nestjs/testing')
  const {JwtService}=require('@nestjs/jwt')
  const {AuthModule}=require('../dist/auth/auth.module.js')
  const {PrismaModule}=require('../dist/prisma/prisma.module.js')
  const {PrismaService}=require('../dist/prisma/prisma.service.js')
  const {SubscriptionsModule}=require('../dist/subscriptions/subscriptions.module.js')
  const {PlatformModule}=require('../dist/platform/platform.module.js')
  const {prisma}=mockPrisma()
  const moduleRef=await Test.createTestingModule({imports:[PrismaModule,AuthModule,SubscriptionsModule,PlatformModule]}).overrideProvider(PrismaService).useValue(prisma).compile()
  const app=moduleRef.createNestApplication({logger:false});app.setGlobalPrefix('api');await app.listen(0,'127.0.0.1')
  try{
    const base=await app.getUrl(), jwt=app.get(JwtService)
    const headersFor=(id,version=0)=>({authorization:'Bearer '+jwt.sign({sub:id,email:'spoof@example.com',version}),'content-type':'application/json'})
    const owner=headersFor('owner'),regular=headersFor('regular'),admin=headersFor('admin')
    assert.equal((await fetch(base+'/api/subscriptions')).status,401)
    assert.equal((await fetch(base+'/api/platform/users')).status,401)
    const own=await fetch(base+'/api/subscriptions?userId=owner',{headers:regular}).then(r=>r.json())
    assert.equal(own.current.tier,'PREMIUM')
    assert.deepEqual(own.plans.map(p=>p.tier),['FREE','PREMIUM'])
    assert.equal(own.current.paidRecord.tier,'PREMIUM')
    assert.equal(own.current.paidRecord.currentPeriodEnd,future.toISOString())
    assert.deepEqual(own.current.workspaceLimits,{personal:null,business:1})
    assert.equal((await fetch(base+'/api/subscriptions',{method:'PATCH',headers:regular,body:JSON.stringify({tier:'PRO'})})).status,404)
    assert.equal((await fetch(base+'/api/platform/me',{headers:regular}).then(r=>r.json())).role,'USER')
    assert.equal((await fetch(base+'/api/platform/users',{headers:regular})).status,403)
    const patch=(headers,role)=>fetch(base+'/api/platform/users/regular/role',{headers,method:'PATCH',body:JSON.stringify({role})})
    assert.equal((await patch(regular,'ADMIN')).status,403)
    assert.equal((await patch(admin,'ADMIN')).status,403)
    assert.equal((await patch(owner,'SITE_OWNER')).status,400)
    assert.equal((await patch(owner,'ADMIN')).status,200)
    assert.equal((await fetch(base+'/api/platform/users',{headers:regular})).status,200)
    assert.equal((await patch(owner,'USER')).status,200)
    assert.equal((await fetch(base+'/api/platform/users',{headers:regular})).status,403)
    const action=(headers,path,body)=>fetch(base+'/api/platform/users/regular/'+path,{headers,method:'PATCH',body:JSON.stringify(body)})
    for(const headers of [regular,admin]){
      assert.equal((await action(headers,'status',{status:'SUSPENDED'})).status,403)
      assert.equal((await action(headers,'subscription',{tier:'FREE'})).status,403)
      assert.equal((await fetch(base+'/api/platform/audit',{headers})).status,403)
    }
    assert.equal((await fetch(base+'/api/platform/stats',{headers:regular})).status,403)
    assert.equal((await fetch(base+'/api/platform/stats',{headers:admin})).status,200)
    assert.equal((await action(owner,'subscription',{tier:'PRO',grantType:'COMPLIMENTARY',expiresAt:future.toISOString()})).status,400)
    assert.equal((await fetch(base+'/api/platform/users?plan=PRO',{headers:owner})).status,400)
    assert.equal((await action(owner,'subscription',{tier:'PREMIUM',grantType:'COMPLIMENTARY',expiresAt:future.toISOString()})).status,200)
    assert.equal((await fetch(base+'/api/subscriptions',{headers:regular}).then(r=>r.json())).current.tier,'PREMIUM')
    assert.equal((await action(owner,'status',{status:'SUSPENDED'})).status,200)
    assert.equal((await fetch(base+'/api/auth/session',{headers:regular})).status,401)
    assert.equal((await fetch(base+'/api/auth/session',{headers:headersFor('regular',1)})).status,401)
    assert.equal((await action(owner,'status',{status:'ACTIVE'})).status,200)
    assert.equal((await fetch(base+'/api/auth/session',{headers:regular})).status,401)
    assert.equal((await fetch(base+'/api/auth/session',{headers:headersFor('regular',2)})).status,200)
    assert.equal((await fetch(base+'/api/platform/audit',{headers:owner}).then(r=>r.json())).events.length,3)

    // The existing shared demo login also respects suspension, revocation and reactivation.
    const previousPassword=process.env.TEST_LOGIN_PASSWORD
    process.env.TEST_LOGIN_PASSWORD='demo-test-only-password'
    try {
      const demoLogin=()=>fetch(base+'/api/auth/test-login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:'demo-test-only-password'})})
      const status=(value)=>fetch(base+'/api/platform/users/demo/status',{headers:owner,method:'PATCH',body:JSON.stringify({status:value})})
      const demoStart=await demoLogin()
      assert.equal(demoStart.status,201)
      const cookie=demoStart.headers.get('set-cookie').split(';')[0]
      assert.equal((await status('SUSPENDED')).status,200)
      assert.equal((await demoLogin()).status,401)
      assert.equal((await fetch(base+'/api/auth/session',{headers:{cookie}})).status,401)
      assert.equal((await status('ACTIVE')).status,200)
      assert.equal((await fetch(base+'/api/auth/session',{headers:{cookie}})).status,401)
      assert.equal((await demoLogin()).status,201)
    } finally {
      if(previousPassword===undefined)delete process.env.TEST_LOGIN_PASSWORD
      else process.env.TEST_LOGIN_PASSWORD=previousPassword
    }
  }finally{await app.close();delete process.env.SITE_OWNER_USER_ID}
})

test('effective-plan filters cover missing, expired, canceled, null-expiry and active subscriptions',()=>{
  const rows=[null,record('FREE'),record('PREMIUM'),record('PRO','TRIALING'),record('PRO','ACTIVE',past),record('PRO','ACTIVE',null),record('PREMIUM','PAUSED')]
  const now=new Date('2026-12-29T00:00:00Z')
  for(const subscription of rows)for(const tier of ['FREE','PREMIUM']){
    assert.equal(matches({subscription},planFilter(tier,now)),effectiveTier(subscription,now)===tier)
  }
})

test('directory search and combined filters, global statistics excluding demo, valid pagination',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,users}=mockPrisma()
  const service=new PlatformService(prisma)
  users.get('regular').lastLoginAt=past
  users.get('regular').accountStatus='SUSPENDED'
  assert.deepEqual((await service.directory('owner',{search:'REGULAR',role:'USER',status:'SUSPENDED',plan:'PREMIUM'})).users.map(u=>u.id),['regular'])
  assert.deepEqual((await service.directory('owner',{role:'SITE_OWNER'})).users.map(u=>u.id),['owner'])
  assert.deepEqual((await service.directory('owner',{role:'ADMIN'})).users.map(u=>u.id),['admin'])
  assert.equal((await service.directory('owner',{plan:'FREE'})).total,2)
  assert.equal((await service.directory('owner',{search:'demo@targetmoney.test'})).total,0)
  assert.deepEqual((await service.directory('owner',{search:'demo@targetmoney.test'})).users.map(u=>u.id),['demo'])
  assert.deepEqual(await service.stats('admin'),{total:3,active:2,suspended:1,free:2,premium:1,newLast30Days:0})
  await assert.rejects(service.directory('owner',{search:['x']}),/Invalid search/)
  await assert.rejects(service.directory('owner',{role:'ROOT'}),/Invalid role/)
  await assert.rejects(service.directory('owner',{page:['1','2']}),/Invalid page/)
  assert.equal((await service.directory('owner',{page:'2'})).users.length,0)
})

test('owner cannot be suspended; repeated suspension is idempotent and revokes sessions',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,users,events}=mockPrisma()
  const service=new PlatformService(prisma)
  await assert.rejects(service.changeStatus('admin','regular','SUSPENDED'),/Only the Site Owner/)
  await assert.rejects(service.changeStatus('owner','owner','SUSPENDED'),/cannot be changed/)
  await assert.rejects(service.changeStatus('owner','regular','DELETE'),/Choose Active or Suspended/)
  await service.changeStatus('owner','regular','SUSPENDED')
  await service.changeStatus('owner','regular','SUSPENDED')
  assert.equal(users.get('regular').sessionVersion,1)
  assert.equal(events.length,1)
  await assert.rejects(service.me('regular'),/Unauthorized/)
  await service.changeStatus('owner','regular','ACTIVE')
  assert.equal(users.get('regular').sessionVersion,2)
  assert.equal(events.length,2)
})

test('subscription grant requires expiry and source; owner can grant own plan, no provider changes',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,users,events}=mockPrisma()
  const service=new PlatformService(prisma)
  const grant={tier:'PREMIUM',grantType:'COMPLIMENTARY',expiresAt:future.toISOString()}
  await assert.rejects(service.changeSubscription('regular','regular',grant),/Only the Site Owner/)
  await assert.rejects(service.changeSubscription('owner','regular',{...grant,expiresAt:past.toISOString()}),/future/)
  await assert.rejects(service.changeSubscription('owner','regular',{...grant,grantType:'STRIPE'}),/Invalid grant type/)
  await assert.rejects(service.changeSubscription('owner','regular',{tier:'PRO'}),/Invalid subscription plan/)
  await assert.rejects(service.changeSubscription('owner','regular',{tier:'PREMIUM'}),/Choose manual/)
  const result=await service.changeSubscription('owner','owner',grant)
  assert.equal(result.plan,'PREMIUM')
  assert.equal(result.grantType,'COMPLIMENTARY')
  assert.equal((await service.me('owner')).role,'SITE_OWNER')
  assert.equal(effectiveTier(users.get('owner').subscription,future),'FREE')
  await service.changeSubscription('owner','owner',{tier:'FREE'})
  assert.equal(effectiveTier(users.get('owner').subscription),'FREE')
  assert.equal(events.length,2)
  users.get('regular').subscription.providerSubscriptionId='provider-secret-identifier'
  await assert.rejects(service.changeSubscription('owner','regular',{tier:'FREE'}),/billing provider/)
  const row=(await service.directory('owner',{search:'regular'})).users[0]
  assert.equal(row.providerManaged,true)
  assert.equal(JSON.stringify(row).includes('provider-secret-identifier'),false)
  const log=await service.audit('owner')
  assert.equal(log.events.length,2)
  assert.equal(log.events[0].target,'owner@example.com')
  assert.equal(log.events[0].action,'SUBSCRIPTION_CHANGED')
  await assert.rejects(service.audit('admin'),/Only the Site Owner/)
})

test('Site Owner manages demo status and plans; demo stays excluded from every user count and cannot gain administrator access',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,users,events}=mockPrisma()
  const service=new PlatformService(prisma)
  const before=await service.stats('owner')
  const grant={tier:'PREMIUM',grantType:'COMPLIMENTARY',expiresAt:future.toISOString()}
  await assert.rejects(service.changeStatus('admin','demo','SUSPENDED'),/Only the Site Owner/)
  await assert.rejects(service.changeSubscription('demo','demo',grant),/Only the Site Owner/)
  await assert.rejects(service.changeSubscription('admin','demo',grant),/Only the Site Owner/)
  await service.changeSubscription('owner','demo',grant)
  await service.changeStatus('owner','demo','SUSPENDED')
  assert.equal(users.get('demo').sessionVersion,1)
  assert.equal(effectiveTier(users.get('demo').subscription),'PREMIUM')
  assert.deepEqual(await service.stats('owner'),before)
  const found=await service.directory('owner',{search:'demo',status:'SUSPENDED',plan:'PREMIUM'})
  assert.equal(found.total,0)
  assert.equal(found.users[0].demo,true)
  assert.equal(found.users[0].plan,'PREMIUM')
  assert.equal(found.users[0].accountStatus,'SUSPENDED')
  await assert.rejects(service.changeRole('owner','demo','ADMIN'),/cannot be changed/)
  await service.changeStatus('owner','demo','ACTIVE')
  await service.changeSubscription('owner','demo',{tier:'FREE'})
  assert.equal(users.get('demo').sessionVersion,2)
  assert.equal((await service.me('demo')).role,'USER')
  assert.equal(events.length,4)
  assert.deepEqual(await service.stats('owner'),before)
})

test('legacy Pro and current Premium coalesce in all totals while expired legacy stays Free',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,users}=mockPrisma()
  const service=new PlatformService(prisma)
  const legacy=users.get('regular').subscription
  users.get('admin').subscription=record('PREMIUM','TRIALING')
  users.get('demo').subscription=record('PRO')
  let stats=await service.stats('owner')
  assert.equal(stats.premium,2);assert.equal(stats.free,1);assert.equal(stats.total,3)
  assert.equal('pro' in stats,false)
  const paid=await service.directory('owner',{plan:'PREMIUM'})
  assert.equal(paid.total,2);assert.equal(paid.users.length,3)
  assert(paid.users.every(u=>u.plan==='PREMIUM'))
  assert.equal(users.get('regular').subscription,legacy)
  assert.equal(legacy.tier,'PRO');assert.equal(legacy.currentPeriodEnd,future)
  legacy.currentPeriodEnd=past
  stats=await service.stats('owner')
  assert.equal(stats.premium,1);assert.equal(stats.free,2)
  assert.equal((await service.directory('owner',{plan:'FREE'})).users.find(u=>u.id==='regular').plan,'FREE')
  const sub=(await new SubscriptionsService(prisma).getForUser('regular')).current
  assert.equal(sub.tier,'FREE');assert.equal(sub.paidRecord.tier,'PREMIUM');assert.equal(sub.paidRecord.currentPeriodEnd,past.toISOString())
  await assert.rejects(service.directory('owner',{plan:'PRO'}),/Invalid plan/)
})
