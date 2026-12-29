const test = require('node:test')
const assert = require('node:assert/strict')
const { newGoogleState, validGoogleState } = require('../dist/auth/google-auth.guard.js')
const { allowedWriteOrigin } = require('../dist/auth/request-origin.js')
const { GoogleStrategy } = require('../dist/auth/google.strategy.js')
process.env.GOOGLE_CLIENT_ID = 'test-only-client-id'
process.env.GOOGLE_CLIENT_SECRET = 'test-only-client-secret'
const verified = { id: 'subject123', emails: [{ value: 'Person@example.com', verified: true }], displayName: 'Person' }

test('Google state must match a cryptographically random 64-character browser state', () => {
  const state = newGoogleState()
  assert.equal(state.length, 64)
  assert.notEqual(state, newGoogleState())
  assert.equal(validGoogleState(state, state), true)
  for (const bad of [undefined, null, '', 'short', newGoogleState(), [state]]) assert.equal(validGoogleState(state, bad), false)
  assert.equal(validGoogleState(undefined, state), false)
})

test('Google sign-in registers a new verified subject, and subsequent logins use the linked user ID', async () => {
  const user = { id: 'user1', email: 'person@example.com', accountStatus:'ACTIVE' }
  let linked = null
  const prisma = {
    googleIdentity: { findUnique: async ({ where }) => where.subject === 'subject123' ? linked : null },
    user: { findUnique: async () => null, create: async ({ data }) => {
      assert.equal(data.email, user.email)
      assert.equal(data.googleIdentity.create.subject, verified.id)
      linked = { user }; return user
    } },
  }
  const strategy = new GoogleStrategy(prisma)
  assert.deepEqual(await strategy.validate('', '', verified), user)
  assert.deepEqual(await strategy.validate('', '', {...verified, emails: [{ value: 'new-email@example.com', verified: true }]}), user)
})

test('unverified email or email matching another account cannot silently register or sign in', async () => {
  let created = false
  const prisma = {
    googleIdentity: { findUnique: async () => null },
    user: { findUnique: async () => ({ id: 'unrelated' }), create: async () => { created = true } },
  }
  const strategy = new GoogleStrategy(prisma)
  await assert.rejects(strategy.validate('', '', {...verified, emails: [{ value: 'person@example.com', verified: false }]}), /verified identity/)
  await assert.rejects(strategy.validate('', '', verified), /could not be completed/)
  assert.equal(created, false)
})

test('workspace listing and creation use authenticated user ID, never a caller-supplied email',async()=>{
  const {WorkspacesService}=require('../dist/workspaces/workspaces.service.js')
  const prisma={workspace:{count:async()=>0,findMany:async({where})=>{assert.equal(where.members.some.userId,'actual-user');return []},create:async({data})=>{assert.equal(data.members.create.userId,'actual-user');return data}},user:{findUnique:async({where})=>{assert.equal(where.id,'actual-user');return {id:'actual-user',accountStatus:'ACTIVE',subscription:null}}}}
  prisma.$transaction=async fn=>fn(prisma)
  const service=new WorkspacesService(prisma)
  assert.deepEqual(await service.listForUser('actual-user'),[])
  await service.create({name:'Personal',userId:'actual-user',userEmail:'other@example.com'})
})

test('cross-origin or missing-origin browser writes are denied; same frontend and bearer clients work', () => {
  const frontend = 'https://targetmoney.onrender.com'
  assert.equal(allowedWriteOrigin('POST', frontend, 'tm_session=token', frontend), true)
  assert.equal(allowedWriteOrigin('PATCH', 'https://untrusted.example', 'tm_session=token', frontend), false)
  assert.equal(allowedWriteOrigin('POST', undefined, 'tm_session=token', frontend), false)
  assert.equal(allowedWriteOrigin('POST', 'null', undefined, frontend), false)
  assert.equal(allowedWriteOrigin('POST', undefined, undefined, frontend), true)
  assert.equal(allowedWriteOrigin('GET', undefined, 'tm_session=token', frontend), true)
})

test('HTTP Google sign-in sends browser-bound state and rejects a mismatched callback before contact with Google', async()=>{
 const { Test }=require('@nestjs/testing')
 const { AuthModule }=require('../dist/auth/auth.module.js')
 const { PrismaModule }=require('../dist/prisma/prisma.module.js')
 const { PrismaService }=require('../dist/prisma/prisma.service.js')
 const moduleRef=await Test.createTestingModule({imports:[PrismaModule,AuthModule]}).overrideProvider(PrismaService).useValue({}).compile()
 const app=moduleRef.createNestApplication({logger:false})
 app.setGlobalPrefix('api')
 await app.listen(0,'127.0.0.1')
 try {
  const base=await app.getUrl()
  const begin=await fetch(base+'/api/auth/google',{redirect:'manual'})
  assert.equal(begin.status,302)
  const location=new URL(begin.headers.get('location'))
  assert.equal(location.hostname,'accounts.google.com')
  const state=location.searchParams.get('state')
  assert.match(state,/^[a-f0-9]{64}$/)
  const cookie=begin.headers.get('set-cookie')
  assert.match(cookie,new RegExp('tm_google_state='+state))
  assert.match(cookie,/HttpOnly/i)
  assert.match(cookie,/SameSite=Lax/i)
  const bad=await fetch(base+'/api/auth/google/callback?code=never-send&state='+newGoogleState(),{redirect:'manual',headers:{cookie:cookie.split(';')[0]}})
  assert.equal(bad.status,303)
  assert.match(bad.headers.get('location'),/\/auth\/callback\?error=google$/)
  assert.match(bad.headers.get('set-cookie'),/tm_google_state=;/)
  const options=await fetch(base+'/api/auth/options').then(r=>r.json())
  assert.equal(options.googleAvailable,true)
 } finally { await app.close() }
})

test('Google identity bound to a suspended account cannot authenticate', async()=>{
  const prisma={googleIdentity:{findUnique:async()=>({user:{id:'suspended',email:'person@example.com',accountStatus:'SUSPENDED'}})}}
  await assert.rejects(new GoogleStrategy(prisma).validate('','',verified),/could not be completed/)
})
