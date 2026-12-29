const test = require('node:test')
const assert = require('node:assert/strict')
const Stripe = require('stripe')
const { StripeBillingService, verifiedState, checkoutParameters, billingAccess } = require('../dist/subscriptions/stripe-billing.service.js')
const { effectiveTier } = require('../dist/subscriptions/plans.js')
const { testBillingConfig } = require('../dist/subscriptions/test-billing-config.js')
const { planFilter } = require('../dist/platform/platform.service.js')
const env = {STRIPE_TEST_BILLING_ENABLED:'true',STRIPE_TEST_SECRET_KEY:'sk_test_fake_test_key',STRIPE_TEST_WEBHOOK_SECRET:'whsec_test_only',STRIPE_TEST_USER_IDS:'tester',STRIPE_TEST_TAX_CODE:'txcd_10103000',SITE_OWNER_USER_ID:'owner'}
test.beforeEach(()=>Object.assign(process.env,env))
test.afterEach(()=>{for(const k of Object.keys(env))delete process.env[k]})
const attempt = {userId:'tester',attemptId:'test-attempt',offerCode:'INTRO_ANNUAL',amountMinor:1200,interval:'YEAR',taxCode:'txcd_10103000',checkoutEmail:'tester@example.com',customerId:null,expiresAt:new Date(Date.now()+7200000),sessionId:null,stripeSubscriptionId:null}
const tester = {id:'tester',email:'tester@example.com',platformRole:'USER',accountStatus:'ACTIVE',subscription:null}
const activeSub = () => {const end=Math.floor(Date.now()/1000)+31536000;return ({
 id:'sub_test',livemode:false,metadata:{targetmoney_attempt_id:attempt.attemptId,targetmoney_user_id:'tester'},customer:'cus_test',
 items:{data:[{quantity:1,price:{id:'price_test',currency:'aud',unit_amount:1200,tax_behavior:'inclusive',recurring:{interval:'year',interval_count:1}}}],has_more:false},
 status:'active',automatic_tax:{enabled:true},current_period_end:end,cancel_at_period_end:false,
 latest_invoice:{customer_address:{country:'AU'},automatic_tax:{enabled:true,status:'complete'},livemode:false,status:'paid',paid:true,currency:'aud',amount_paid:1200,subscription:'sub_test',customer:'cus_test',lines:{data:[{proration:false,type:'subscription',price:{id:'price_test'},amount:1200,tax_amounts:[{amount:109,inclusive:true,taxability_reason:'standard_rated'}],period:{end}}]}}
})}
test('checkout is disabled by default, rejects live keys and permits only dedicated regular testers',()=>{
 assert.equal(billingAccess(tester).checkoutAvailable,true)
 for(const u of [{...tester,id:'not-allowed'},{...tester,email:'demo@targetmoney.test'},{...tester,accountStatus:'SUSPENDED'},{...tester,platformRole:'ADMIN'},{...tester,id:'owner'},{...tester,subscription:{tier:'PREMIUM',status:'ACTIVE',currentPeriodEnd:new Date('2099-01-01')}}])
  assert.equal(billingAccess(u).checkoutAvailable,false)
 process.env.STRIPE_TEST_SECRET_KEY='sk_live_not_allowed'
 assert.equal(testBillingConfig(),null); assert.equal(billingAccess(tester).checkoutAvailable,false)
})
test('server-owned recurring price and immutable checkout reservation',()=>{
 const params=checkoutParameters(attempt)
 assert.equal(params.mode,'subscription')
 assert.equal(params.line_items[0].price_data.tax_behavior,'inclusive')
 assert.equal(params.line_items[0].price_data.product_data.tax_code,attempt.taxCode)
 assert.equal(params.automatic_tax.enabled,true)
 assert.equal(params.billing_address_collection,'required')
 assert.deepEqual(checkoutParameters({...attempt,customerId:'cus_test'}).customer_update,{address:'auto'})
 assert.throws(()=>checkoutParameters({...attempt,taxCode:null}))
 assert.equal(params.line_items[0].price_data.currency,'aud')
 assert.equal(params.line_items[0].price_data.unit_amount,1200)
 assert.equal(params.line_items[0].price_data.recurring.interval,'year')
 assert.equal(params.subscription_data.metadata.targetmoney_user_id,'tester')
 assert.equal(params.subscription_data.metadata.targetmoney_attempt_id,attempt.attemptId)
 assert.equal(params.client_reference_id,'tester')
 assert.deepEqual(checkoutParameters(attempt),params)
})
test('signed provider state must identify the exact customer, price and paid invoice',()=>{
 const sub=activeSub(), state=verifiedState(sub,attempt)
 assert.equal(state.status,'ACTIVE');assert.equal(state.testMode,true)
 assert.equal(effectiveTier({...state,userId:'tester'}),'PREMIUM')
 assert.equal(effectiveTier({...state,userId:'other'}),'FREE')
 for(const invalid of [{...sub,livemode:true},{...sub,metadata:{targetmoney_attempt_id:'other',targetmoney_user_id:'tester'}},{...sub,metadata:{targetmoney_attempt_id:attempt.attemptId,targetmoney_user_id:'other'}},{...sub,items:{...sub.items,data:[{quantity:1,price:{currency:'usd',unit_amount:1200,recurring:{interval:'year',interval_count:1}}}]}}])
  assert.throws(()=>verifiedState(invalid,attempt))
 assert.throws(()=>verifiedState(sub,{...attempt,amountMinor:1700}))
 for(const invoice of [null,{...sub.latest_invoice,paid:false},{...sub.latest_invoice,amount_paid:0},{...sub.latest_invoice,subscription:'sub_other'}])
  assert.notEqual(verifiedState({...sub,latest_invoice:invoice},attempt).status,'ACTIVE')
 assert.equal(verifiedState({...sub,status:'past_due'},attempt).status,'PAST_DUE')
 assert.equal(verifiedState({...sub,status:'canceled'},attempt).status,'CANCELED')
 assert.equal(verifiedState({...sub,cancel_at_period_end:true},attempt).cancelAtPeriodEnd,true)
 assert.equal(verifiedState({...sub,current_period_end:1},attempt).status,'INCOMPLETE')
 assert.equal(verifiedState({...sub,current_period_end:sub.current_period_end+31536000},attempt).status,'INCOMPLETE')
 delete process.env.STRIPE_TEST_BILLING_ENABLED
 assert.equal(effectiveTier({...state,userId:'tester'}),'FREE')
})
function fixture() {
 let taxReady=true, registered=true, row=null, user={...tester}, creates=0, retrievals=0, source=activeSub(), idempotency, params
 const session = {id:'cs_test_1',status:'open',livemode:false,url:'https://checkout.stripe.com/c/pay/test'}
 const db={
  user:{findUnique:async({where})=>where.id===user.id?user:null},
  subscriptionPricing:{findUnique:async()=>null},
  stripeTestCheckout:{
   findUnique:async({where})=>row&&(row.attemptId===where.attemptId||row.userId===where.userId)?{...row}:null,
   upsert:async({create,update})=>row={...(row?{...row,...update}:create)},
   updateMany:async({where,data})=>{if(row?.attemptId!==where.attemptId)return {count:0};row={...row,...data};return {count:1}},
   update:async({where,data})=>{assert.equal(where.attemptId,row.attemptId);row={...row,...data};return row},
   deleteMany:async()=>{row=null;return {count:1}},
  },
  subscription:{upsert:async({create,update})=>user.subscription=user.subscription?{...user.subscription,...update}:create},
  $transaction:async fn=>fn(db),
 }
 const service=new StripeBillingService(db)
 const sdk=new Stripe(env.STRIPE_TEST_SECRET_KEY)
 service.stripeClient=()=>({
  webhooks:sdk.webhooks,
  tax:{settings:{retrieve:async()=>({status:taxReady?'active':'pending',livemode:false,head_office:taxReady?{address:{country:'AU'}}:null})},
    registrations:{list:async()=>({data:registered?[{status:'active',country:'AU',livemode:false}]:[]})}},
  checkout:{sessions:{create:async(p,o)=>{creates++;params=p;idempotency=o.idempotencyKey;return {...session,metadata:p.metadata}},retrieve:async()=>{retrievals++;return session}}},
  subscriptions:{retrieve:async()=>source},
  billingPortal:{sessions:{create:async p=>{assert.equal(p.customer,'cus_test');return {url:'https://billing.stripe.com/p/session/test',livemode:false}}}}
 })
 const sign=(event)=>{const raw=JSON.stringify(event);return [Buffer.from(raw),sdk.webhooks.generateTestHeaderString({payload:raw,secret:env.STRIPE_TEST_WEBHOOK_SECRET})]}
 return {service,sign,set taxReady(v){taxReady=v},set registered(v){registered=v},get row(){return row},get user(){return user},get creates(){return creates},get retrievals(){return retrievals},get idempotency(){return idempotency},get params(){return params},get source(){return source},set source(s){source=s}}
}
test('only accepted current offer creates session; retry resumes and does not grant access',async()=>{
 const f=fixture(),body={offerCode:'INTRO_ANNUAL',amountMinor:1200}
 await assert.rejects(f.service.startCheckout('other',body),{status:403})
 await assert.rejects(f.service.startCheckout('tester',{...body,amountMinor:1}),{status:409})
 await assert.rejects(f.service.startCheckout('tester',{offerCode:'ANNUAL',amountMinor:1700}),{status:409})
 assert.equal(f.creates,0)
 assert.equal((await f.service.startCheckout('tester',body)).url,'https://checkout.stripe.com/c/pay/test')
 assert.equal(f.creates,1);assert.equal(f.idempotency,'tm-test-checkout-'+f.row.attemptId)
 await f.service.startCheckout('tester',body)
 assert.equal(f.creates,1);assert.equal(f.retrievals,1);assert.equal(f.user.subscription,null)
 await assert.rejects(f.service.portal('tester'),{status:403})
})
test('verified webhook activates, handles payment failure and cancellation, rejects unsigned/live events, keeps portal available',async()=>{
 const f=fixture();await f.service.startCheckout('tester',{offerCode:'INTRO_ANNUAL',amountMinor:1200})
 const sub={...activeSub(),metadata:f.params.metadata}
 f.source=sub
 const event={livemode:false,type:'invoice.paid',data:{object:{subscription:'sub_test'}}}
 const [raw,sig]=f.sign(event)
 await assert.rejects(f.service.webhook(raw,'fake'),{status:400})
 assert.equal(f.user.subscription,null)
 await assert.rejects(f.service.webhook(...f.sign({...event,livemode:true})),{status:400})
 await f.service.webhook(raw,sig)
 assert.equal(f.user.subscription.status,'ACTIVE')
 assert.equal(effectiveTier(f.user.subscription),'PREMIUM')
 await f.service.webhook(raw,sig)
 assert.equal(f.user.subscription.status,'ACTIVE')
 assert.equal((await f.service.portal('tester')).url,'https://billing.stripe.com/p/session/test')
 const renewedEnd=sub.current_period_end+31536000
 f.source={...sub,current_period_end:renewedEnd,latest_invoice:{...sub.latest_invoice,lines:{data:[{...sub.latest_invoice.lines.data[0],period:{end:renewedEnd}}]}}};await f.service.webhook(raw,sig)
 assert.equal(f.user.subscription.currentPeriodEnd.getTime(),renewedEnd*1000)
 f.source={...f.source,cancel_at_period_end:true};await f.service.webhook(raw,sig)
 assert.equal(f.user.subscription.cancelAtPeriodEnd,true)
 assert.equal(effectiveTier(f.user.subscription),'PREMIUM')
 f.source={...sub,status:'past_due'};await f.service.webhook(raw,sig)
 assert.equal(effectiveTier(f.user.subscription),'FREE')
 f.source={...sub,status:'canceled'};await f.service.webhook(raw,sig)
 assert.equal(f.user.subscription.status,'CANCELED')
 assert.equal(billingAccess(f.user).checkoutAvailable,true)
})

test('HTTP route passes original signed bytes, requires auth for checkout and portal',async()=>{
 const {Test}=require('@nestjs/testing')
 const {StripeBillingController}=require('../dist/subscriptions/stripe-billing.controller.js')
 const {JwtAuthGuard}=require('../dist/auth/jwt-auth.guard.js')
 const {UnauthorizedException}=require('@nestjs/common')
 const f=fixture()
 const module=await Test.createTestingModule({controllers:[StripeBillingController],providers:[{provide:StripeBillingService,useValue:f.service}]}).overrideGuard(JwtAuthGuard).useValue({
  canActivate(context){const req=context.switchToHttp().getRequest();if(req.headers.authorization!=='Bearer tester')throw new UnauthorizedException();req.user={userId:'tester'};return true}
 }).compile()
 const app=module.createNestApplication({rawBody:true});app.setGlobalPrefix('api');await app.listen(0,'127.0.0.1')
 try{
  const base=(await app.getUrl())+'/api/subscriptions'
  const headers={'Content-Type':'application/json'}
  assert.equal((await fetch(base+'/checkout',{method:'POST',headers,body:JSON.stringify({offerCode:'INTRO_ANNUAL',amountMinor:1200})})).status,401)
  assert.equal((await fetch(base+'/portal',{method:'POST',headers})).status,401)
  const checkout=await fetch(base+'/checkout',{method:'POST',headers:{...headers,authorization:'Bearer tester'},body:JSON.stringify({offerCode:'INTRO_ANNUAL',amountMinor:1200})})
  assert.equal(checkout.status,201)
  f.source={...activeSub(),metadata:f.params.metadata}
  const [raw,sig]=f.sign({livemode:false,type:'invoice.paid',data:{object:{subscription:'sub_test'}}})
  assert.equal((await fetch(base+'/stripe/webhook',{method:'POST',headers,body:raw})).status,400)
  assert.equal((await fetch(base+'/stripe/webhook',{method:'POST',headers:{...headers,'stripe-signature':sig},body:raw})).status,200)
  assert.equal(f.user.subscription.status,'ACTIVE')
 }finally{await app.close()}
})

test('checkout waits for a confirmed tax code and active Australian sandbox tax setup',async()=>{
 const f=fixture(), body={offerCode:'INTRO_ANNUAL',amountMinor:1200}
 delete process.env.STRIPE_TEST_TAX_CODE
 assert.equal(billingAccess(tester).checkoutAvailable,false)
 assert.equal(billingAccess(tester).taxSetupPending,true)
 await assert.rejects(f.service.startCheckout('tester',body),{status:503})
 process.env.STRIPE_TEST_TAX_CODE=env.STRIPE_TEST_TAX_CODE
 f.taxReady=false
 await assert.rejects(f.service.startCheckout('tester',body),{status:503})
 f.taxReady=true; f.registered=false
 await assert.rejects(f.service.startCheckout('tester',body),{status:503})
 assert.equal(f.creates,0);assert.equal(f.row,null)
 f.registered=true
 await f.service.startCheckout('tester',body)
 assert.equal(f.creates,1);assert.equal(f.row.taxCode,env.STRIPE_TEST_TAX_CODE)
})
test('inclusive tax verification requires a completed calculation and the exact gross price',()=>{
 const sub=activeSub(),invoice=sub.latest_invoice,line=invoice.lines.data[0]
 assert.equal(verifiedState(sub,attempt).status,'ACTIVE')
 assert.throws(()=>verifiedState({...sub,automatic_tax:{enabled:false}},attempt))
 for(const invalid of [
   {...invoice,amount_paid:1320},
   {...invoice,automatic_tax:{enabled:true,status:'requires_location_inputs'}},
   {...invoice,customer_address:null},
   {...invoice,lines:{data:[{...line,tax_amounts:[{inclusive:false,taxability_reason:'standard_rated'}]}]}},
   {...invoice,lines:{data:[{...line,tax_amounts:[{inclusive:true,taxability_reason:'not_collecting'}]}]}},
 ]) assert.equal(verifiedState({...sub,latest_invoice:invalid},attempt).status,'INCOMPLETE')
})
