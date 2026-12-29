const test=require('node:test')
const assert=require('node:assert/strict')
const {initialPricing,pricingChange,publicPricing}=require('../dist/subscriptions/pricing.js')
const {SubscriptionsService}=require('../dist/subscriptions/subscriptions.service.js')
const {PlatformService}=require('../dist/platform/platform.service.js')
const now=new Date('2026-12-29T12:00:00.000Z')
const valid={...initialPricing}
function fixture(){
 const users=new Map([
  ['owner',{id:'owner',email:'owner@example.com',platformRole:'USER',accountStatus:'ACTIVE',sessionVersion:0,subscription:null}],
  ['admin',{id:'admin',email:'admin@example.com',platformRole:'ADMIN',accountStatus:'ACTIVE',sessionVersion:0,subscription:null}],
  ['regular',{id:'regular',email:'regular@example.com',platformRole:'USER',accountStatus:'ACTIVE',sessionVersion:0,subscription:{tier:'PREMIUM',status:'ACTIVE',currentPeriodEnd:new Date('2099-01-01'),cancelAtPeriodEnd:true,grantType:'COMPLIMENTARY'}}],
  ['demo',{id:'demo',email:'demo@targetmoney.test',platformRole:'ADMIN',accountStatus:'ACTIVE',sessionVersion:0,subscription:null}],
 ])
 let row=null
 const audit=[]
 const db={
  user:{findUnique:async({where})=>users.get(where.id)||null,findMany:async({where})=>[...users.values()].filter(u=>where.id.in.includes(u.id))},
  subscriptionPricing:{
   findUnique:async({where})=>{assert.equal(where.id,'premium');return row},
   create:async({data})=>{assert.equal(row,null);row={...data};return row},
   updateMany:async({where,data})=>{assert.equal(where.id,'premium');if(!row||where.version!==row.version)return{count:0};row={...row,...data,version:row.version+data.version.increment};return{count:1}}
  },
  platformAuditEvent:{create:async({data})=>audit.push({...data,id:'audit'+audit.length,createdAt:now}),findMany:async()=>audit},
  $transaction:async(fn,{isolationLevel})=>{assert.equal(isolationLevel,'Serializable');return fn(db)}
 }
 return {db,audit,users}
}
test('only A$12 annual introductory offer is advertised; configured standard options disabled and no expiry',()=>{
 assert.deepEqual(initialPricing,{version:0,monthlyAmountMinor:200,monthlyEnabled:false,annualAmountMinor:1700,annualEnabled:false,introAmountMinor:1200,introEnabled:true,introEndsAt:null})
 assert.deepEqual(publicPricing(valid,now),{currency:'AUD',offers:[{code:'INTRO_ANNUAL',amountMinor:1200,currency:'AUD',interval:'YEAR',introductory:true,offerEndsAt:null}]})
})
test('offer expiration boundary never enables another option or changes configured prices',()=>{
 const before={...valid,introEndsAt:now.toISOString()}
 assert.equal(publicPricing(before,new Date(now.getTime()-1)).offers.length,1)
 assert.equal(publicPricing(before,now).offers.length,0)
 assert.equal(publicPricing({...before,monthlyEnabled:true,annualEnabled:true},now).offers.map(o=>o.code).join(','),'MONTHLY,ANNUAL')
 assert.equal(publicPricing({...valid,introEnabled:false},now).offers.length,0)
 assert.deepEqual(initialPricing,valid)
})
test('pricing validates complete integer cent amounts, booleans, expiry and optimistic version',()=>{
 assert.deepEqual(pricingChange(valid),valid)
 for(const patch of [
  {monthlyAmountMinor:2.01},{annualAmountMinor:'1700'},{introAmountMinor:0},{introAmountMinor:-12},{introAmountMinor:1e10},
  {monthlyEnabled:'true'},{annualEnabled:1},{introEnabled:null},{version:-1},{version:1.2},{version:'0'},
  {introEndsAt:'2026-02-31T00:00:00.000Z'},{introEndsAt:'invalid'},{introEndsAt:'2026-12-31'},
  {introAmountMinor:1700},{introAmountMinor:2000},{currency:'USD'},{lifetimeEnabled:true},{providerPriceId:'spoof'}
 ])assert.throws(()=>pricingChange({...valid,...patch}),{status:400},JSON.stringify(patch))
 assert.throws(()=>pricingChange(undefined),{status:400})
 assert.throws(()=>pricingChange({version:0}),{status:400})
 assert.equal(pricingChange({...valid,introEndsAt:now.toISOString()}).introEndsAt,now.toISOString())
})
test('owner-only pricing changes persist atomically, reject stale versions, audit and do not alter subscriptions',async()=>{
 process.env.SITE_OWNER_USER_ID='owner'
 const {db,audit,users}=fixture(),service=new PlatformService(db)
 const original=users.get('regular').subscription
 for(const id of ['admin','regular','demo']){
  await assert.rejects(service.pricing(id),/Only the Site Owner/)
  await assert.rejects(service.changePricing(id,valid),/Only the Site Owner/)
 }
 assert.deepEqual(await service.pricing('owner'),valid)
 assert.equal(audit.length,0)
 const s=await service.changePricing('owner',{...valid,monthlyEnabled:true})
 assert.equal(s.version,1);assert.equal(s.monthlyEnabled,true)
 assert.deepEqual(await service.pricing('owner'),s)
 await assert.rejects(service.changePricing('owner',{...valid,introEnabled:false}),/Pricing changed/)
 const next=await service.changePricing('owner',{...s,monthlyEnabled:false,introEndsAt:'2000-01-01T00:00:00.000Z'})
 assert.equal(next.version,2);assert.equal(audit.length,2)
 assert.equal(audit[0].action,'PRICING_CHANGED');assert.equal(audit[0].actorId,'owner')
 assert.equal(audit[0].before.monthlyEnabled,false);assert.equal(audit[0].after.monthlyEnabled,true)
 assert.equal((await service.audit('owner')).events[0].target,'Premium pricing')
 assert.equal(users.get('regular').subscription,original)
 const result=await new SubscriptionsService(db).getForUser('regular')
 assert.equal(result.current.tier,'PREMIUM');assert.equal(result.billingAvailable,false)
 assert.deepEqual(result.pricing.offers,[])
 assert.equal('version' in result.pricing,false)
 assert.equal('annualAmountMinor' in result.pricing,false)
})
test('HTTP pricing denies unauthenticated users and non-owners; public plan read exposes only active offers',async()=>{
 process.env.SITE_OWNER_USER_ID='owner'
 const {Test}=require('@nestjs/testing'),{JwtService}=require('@nestjs/jwt')
 const {AppModule}=require('../dist/app.module.js'),{PrismaService}=require('../dist/prisma/prisma.service.js')
 const {db}=fixture()
 const mod=await Test.createTestingModule({imports:[AppModule]}).overrideProvider(PrismaService).useValue(db).compile()
 const app=mod.createNestApplication({logger:false});app.setGlobalPrefix('api');await app.listen(0,'127.0.0.1')
 try{
  const base=(await app.getUrl())+'/api'
  const jwt=mod.get(JwtService)
  const req=(user,path,method='GET',data)=>fetch(base+path,{method,headers:{...(user?{Authorization:'Bearer '+jwt.sign({sub:user,version:0})}:{}),'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})})
  assert.equal((await req(null,'/platform/pricing')).status,401)
  assert.equal((await req(null,'/platform/pricing','PATCH',valid)).status,401)
  for(const user of ['admin','regular','demo']){
   assert.equal((await req(user,'/platform/pricing')).status,403)
   assert.equal((await req(user,'/platform/pricing','PATCH',valid)).status,403)
  }
  const start=await (await req('owner','/platform/pricing')).json()
  assert.deepEqual(start,valid)
  assert.equal((await req('owner','/platform/pricing','PATCH',{...start,introAmountMinor:-1})).status,400)
  const plan=await (await req('regular','/subscriptions')).json()
  assert.deepEqual(plan.pricing.offers,publicPricing(valid).offers)
  const r=await req('owner','/platform/pricing','PATCH',{...start,introEnabled:false,annualEnabled:true})
  assert.equal(r.status,200)
  const saved=await r.json();assert.equal(saved.version,1)
  const updated=await (await req('regular','/subscriptions')).json()
  assert.deepEqual(updated.pricing.offers.map(o=>[o.code,o.amountMinor]),[['ANNUAL',1700]])
  assert.equal(updated.current.tier,'PREMIUM');assert.equal(updated.billingAvailable,false)
  assert.equal((await req('owner','/platform/pricing','PATCH',start)).status,409)
  assert.equal((await req('owner','/platform/audit')).status,200)
 }finally{await app.close()}
})
