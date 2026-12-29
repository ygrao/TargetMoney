const test = require('node:test')
const assert = require('node:assert/strict')
const { planCatalog, effectiveTier, planEntitlements, subscriptionView } = require('../dist/subscriptions/plans.js')
const { SubscriptionsService } = require('../dist/subscriptions/subscriptions.service.js')
const { effectivePlatformRole, platformPermissions } = require('../dist/platform/platform-roles.js')
const { PlatformService } = require('../dist/platform/platform.service.js')
const future = new Date('2099-01-01T00:00:00Z')
const past = new Date('2000-01-01T00:00:00Z')
const record = (tier, status = 'ACTIVE', end = future, cancelAtPeriodEnd = false) =>
  ({ tier, status, currentPeriodEnd: end, cancelAtPeriodEnd })
const roleAccount = (id, email, platformRole = 'USER') => ({ id, email, platformRole })

test('three approved tiers and no invented paid prices; Premium sharing and Pro business/team inheritance', () => {
  assert.deepEqual(planCatalog.map(p => p.tier), ['FREE','PREMIUM','PRO'])
  assert.equal(planCatalog[0].price.amountMinor, 0)
  assert.equal(planCatalog[1].price, null)
  assert.equal(planCatalog[2].price, null)
  assert.deepEqual(planEntitlements('FREE'),{personalMoneyManagement:true,workspaceSharing:false,businessWorkspaces:false,teamAccess:false})
  assert.deepEqual(planEntitlements('PREMIUM'),{personalMoneyManagement:true,workspaceSharing:true,businessWorkspaces:false,teamAccess:false})
  assert.deepEqual(planEntitlements('PRO'),{personalMoneyManagement:true,workspaceSharing:true,businessWorkspaces:true,teamAccess:true})
})

test('default Free, active or trialing paid access only with unexpired period, cancels at period end', () => {
  assert.equal(effectiveTier(null),'FREE')
  assert.equal(effectiveTier(record('PRO')),'PRO')
  assert.equal(effectiveTier(record('PREMIUM','TRIALING')),'PREMIUM')
  assert.equal(effectiveTier(record('PRO','ACTIVE',future,true)),'PRO')
  assert.equal(effectiveTier(record('PRO','ACTIVE',past,true)),'FREE')
  assert.equal(effectiveTier(record('PRO','ACTIVE',null)),'FREE')
  for(const status of ['INCOMPLETE','PAST_DUE','UNPAID','CANCELED','PAUSED']) assert.equal(effectiveTier(record('PRO',status)),'FREE')
  const expired=subscriptionView(record('PRO','ACTIVE',past))
  assert.equal(expired.tier,'FREE')
  assert.equal(expired.entitlements.teamAccess,false)
  assert.equal(expired.paidRecord.tier,'PRO')
})

test('read-only subscription view only reads authenticated account and no provider identifiers',async()=>{
  const prisma={user:{findUnique:async({where,select})=>{
    assert.equal(where.id,'authenticated-user')
    assert.deepEqual(Object.keys(select.subscription.select).sort(),['cancelAtPeriodEnd','currentPeriodEnd','status','tier'])
    return {subscription:null}
  }}}
  const service=new SubscriptionsService(prisma)
  const result=await service.getForUser('authenticated-user')
  assert.equal(result.current.tier,'FREE');assert.equal(result.billingAvailable,false);assert.equal(result.restrictionsActive,false)
  await assert.rejects(new SubscriptionsService({user:{findUnique:async()=>null}}).getForUser('unknown'),/Unauthorized/)
})

test('explicit site-owner ID only; paid tiers cannot grant platform roles and demo is never elevated',()=>{
  assert.equal(effectivePlatformRole(roleAccount('regular','person@example.com'),''),'USER')
  assert.equal(effectivePlatformRole({...roleAccount('regular','person@example.com'),subscription:record('PRO')},'owner'),'USER')
  assert.equal(effectivePlatformRole(roleAccount('owner','owner@example.com'),'owner'),'SITE_OWNER')
  assert.equal(effectivePlatformRole(roleAccount('demo','demo@targetmoney.test','ADMIN'),'demo'),'USER')
  assert.equal(effectivePlatformRole(roleAccount('admin','admin@example.com','ADMIN'),'owner'),'ADMIN')
  assert.deepEqual(platformPermissions('USER'),{viewUserDirectory:false,manageAdministratorRoles:false})
  assert.deepEqual(platformPermissions('ADMIN'),{viewUserDirectory:true,manageAdministratorRoles:false})
  assert.deepEqual(platformPermissions('SITE_OWNER'),{viewUserDirectory:true,manageAdministratorRoles:true})
})

function mockPrisma() {
  const users = new Map([
    ['owner',{...roleAccount('owner','owner@example.com'),subscription:null,createdAt:past,sessionVersion:0}],
    ['admin',{...roleAccount('admin','admin@example.com','ADMIN'),subscription:null,createdAt:past,sessionVersion:0}],
    ['regular',{...roleAccount('regular','regular@example.com'),subscription:record('PRO'),createdAt:past,sessionVersion:0}],
    ['demo',{...roleAccount('demo','demo@targetmoney.test'),subscription:null,createdAt:past,sessionVersion:0}],
  ])
  const audit=[]
  let directoryCalls=0
  const prisma={
    user:{
      findUnique:async({where})=>users.get(where.id)||null,
      findMany:async({select,skip,take})=>{
        directoryCalls++
        assert.deepEqual(Object.keys(select).sort(),['createdAt','email','id','platformRole','subscription'])
        assert.equal(take,26)
        return [...users.values()].slice(skip,skip+take)
      },
      updateMany:async({where,data})=>{
        const user=users.get(where.id)
        if(user?.platformRole!==where.platformRole)return {count:0}
        user.platformRole=data.platformRole;return {count:1}
      },
    },
    platformRoleChange:{create:async({data})=>audit.push(data)},
    $transaction:fn=>fn(prisma),
  }
  return {users,audit,prisma,calls:()=>directoryCalls}
}

test('directory deny by default; administrator sees minimal account metadata, not credentials or finance data',async()=>{
  process.env.SITE_OWNER_USER_ID='owner'
  const {prisma,calls}=mockPrisma()
  const service=new PlatformService(prisma)
  await assert.rejects(service.directory('regular'),/administration access/)
  await assert.rejects(service.directory('demo'),/administration access/)
  assert.equal(calls(),0)
  const list=await service.directory('admin')
  assert.deepEqual(Object.keys(list.users[0]).sort(),['createdAt','demo','email','id','plan','role'])
  assert.equal(list.users.find(u=>u.id==='regular').plan,'PRO')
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
    const headersFor=id=>({authorization:'Bearer '+jwt.sign({sub:id,email:'spoof@example.com',version:0}),'content-type':'application/json'})
    const owner=headersFor('owner'),regular=headersFor('regular'),admin=headersFor('admin')
    assert.equal((await fetch(base+'/api/subscriptions')).status,401)
    assert.equal((await fetch(base+'/api/platform/users')).status,401)
    const own=await fetch(base+'/api/subscriptions?userId=owner',{headers:regular}).then(r=>r.json())
    assert.equal(own.current.tier,'PRO')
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
  }finally{await app.close();delete process.env.SITE_OWNER_USER_ID}
})
