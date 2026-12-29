const test = require('node:test')
const assert = require('node:assert/strict')
const { hashPassword, verifyPassword, validNewPassword, normalizeEmail, newPasswordToken, readPasswordToken, tokenDigest } = require('../dist/auth/password-crypto.js')
const { PasswordService } = require('../dist/auth/password.service.js')
const { AuthMailService, passwordLinkUrl } = require('../dist/auth/auth-mail.service.js')
const { JwtStrategy } = require('../dist/auth/jwt.strategy.js')
const password = 'correct horse battery staple'
const replacement = 'a different secure passphrase'

// Simulate the database operations used by the service. These tests exercise
// the code paths and predicates; they are not a substitute for real DB tests.
function memory() {
  const users = new Map(), links = new Map(), counters = new Map(), messages = []
  const add = (email, google = false) => {
    const row = { id: 'user-' + (users.size + 1), email, sessionVersion: 0, accountStatus:'ACTIVE', lastLoginAt:null, passwordCredential: null, googleIdentity: google ? { subject: 'google-'+email } : null }
    users.set(email, row); return row
  }
  const byId = id => [...users.values()].find(u => u.id === id)
  const prisma = {
    authThrottle: {
      upsert: async ({where,create}) => { if(counters.has(where.key)) counters.get(where.key).count++; else counters.set(where.key, {...create,count:1}); return counters.get(where.key) },
      deleteMany: async ()=>({count:0}),
    },
    user: {
      findUnique: async ({where}) => where.email ? users.get(where.email) || null : byId(where.id) || null,
      create: async ({data}) => { assert.ok(!users.has(data.email)); const u=add(data.email);u.passwordCredential={hash:data.passwordCredential.create.hash};return u },
      updateMany: async ({where,data})=>{
        const u=byId(where.id)
        if(!u || (where.email && u.email!==where.email) || u.sessionVersion!==where.sessionVersion || (where.accountStatus && u.accountStatus!==where.accountStatus)) return {count:0}
        if(where.passwordCredential?.is===null && u.passwordCredential || where.passwordCredential?.isNot===null && !u.passwordCredential || where.googleIdentity?.isNot===null&&!u.googleIdentity)return {count:0}
        if(data.sessionVersion)u.sessionVersion+=data.sessionVersion.increment;if(data.lastLoginAt)u.lastLoginAt=data.lastLoginAt;return {count:1}
      },
    },
    passwordCredential: {
      create: async ({data})=>{assert.equal(byId(data.userId).passwordCredential,null);byId(data.userId).passwordCredential={hash:data.hash}},
      update: async ({where,data})=>{assert.ok(byId(where.userId).passwordCredential);byId(where.userId).passwordCredential={hash:data.hash}},
    },
    passwordLink: {
      create: async ({data})=>{links.set(data.digest,{...data,usedAt:null})},
      findUnique: async ({where})=>links.get(where.digest)||null,
      deleteMany: async ()=>({count:0}),
      updateMany: async ({where,data})=>{
        let count=0
        for(const l of links.values()) {
          if(where.digest&&where.digest!==l.digest || where.email&&where.email!==l.email || l.usedAt || where.expiresAt&&l.expiresAt<=where.expiresAt.gt) continue
          l.usedAt=data.usedAt;count++
        }
        return {count}
      },
    },
    $transaction: async fn => {
      const snapshots = [structuredClone(users),structuredClone(links)]
      try{return await fn(prisma)}catch(e){users.clear();links.clear();for(const [k,v] of snapshots[0])users.set(k,v);for(const [k,v] of snapshots[1])links.set(k,v);throw e}
    },
  }
  const mail={sendLink:async (email,purpose,token)=>{messages.push({email,purpose,token})},passwordChanged:async email=>{messages.push({email,changed:true})}}
  return { users, links, messages, add, prisma, service:new PasswordService(prisma,mail) }
}
function enableMail(){process.env.RESEND_API_KEY='fake-test-key';process.env.AUTH_EMAIL_FROM='TargetMoney <test@example.com>'}
const finish = (service,purpose,token,pass=password,userId) => service.finish(purpose,{token,password:pass,confirmation:pass},userId)

test('password hashes have independent salts, use strong derivation and reject incorrect or missing credentials',async()=>{
  const a=await hashPassword(password),b=await hashPassword(password)
  assert.notEqual(a,b);assert.match(a,/^pbkdf2-sha256\$600000\$[a-f0-9]{32}\$[a-f0-9]{64}$/)
  assert.equal(await verifyPassword(password,a),true)
  assert.equal(await verifyPassword(replacement,a),false)
  assert.equal(await verifyPassword(password,null),false)
  assert.throws(()=>validNewPassword('short','short'),/15–128/)
  assert.throws(()=>validNewPassword(password,replacement),/do not match/)
  assert.equal(normalizeEmail(' Upper@Example.COM '),'upper@example.com')
})

test('email links use random tokens, store only digests and place secrets in URL fragments',()=>{
  const t=newPasswordToken();assert.notEqual(t,newPasswordToken());assert.equal(readPasswordToken(t),tokenDigest(t))
  assert.throws(()=>readPasswordToken('short'),/Invalid/)
  const url=new URL(passwordLinkUrl('REGISTER',t))
  assert.equal(url.pathname,'/auth/password');assert.equal(url.search,'');assert.equal(new URLSearchParams(url.hash.slice(1)).get('token'),t)
})

test('registration requires email token proof; duplicate addresses and demo cannot be taken over',async()=>{
  enableMail()
  const {service,users,links,messages,add}=memory()
  add('google@example.com',true);add('demo@targetmoney.test')
  const accepted=await service.emailLink('REGISTER','new@example.com')
  assert.equal(users.has('new@example.com'),false)
  const {token}=messages[0];assert.equal(links.has(token),false);assert.ok(links.has(tokenDigest(token)))
  assert.deepEqual(await service.emailLink('REGISTER','google@example.com'),accepted)
  assert.deepEqual(await service.emailLink('REGISTER','demo@targetmoney.test'),accepted)
  assert.equal(messages.length,1)
  await assert.rejects(finish(service,'RESET',token),/Invalid/)
  await finish(service,'REGISTER',token)
  const u=users.get('new@example.com');assert.ok(u.passwordCredential.hash);assert.notEqual(u.passwordCredential.hash,password)
  assert.deepEqual(await service.login({email:'NEW@example.com',password}),{id:u.id,email:u.email,sessionVersion:0})
  await assert.rejects(finish(service,'REGISTER',token),/Invalid/)
  await assert.rejects(service.login({email:'new@example.com',password:replacement}),/incorrect/)
  await assert.rejects(service.login({email:'missing@example.com',password}),/incorrect/)
})

test('reset links expire, reset revokes old session version and outstanding links, and cannot reset Google-only accounts',async()=>{
  enableMail()
  const {service,users,messages,links,prisma,add}=memory()
  const u=add('pw@example.com');u.passwordCredential={hash:await hashPassword(password)}
  add('google@example.com',true)
  const strategy=new JwtStrategy(prisma)
  await strategy.validate({sub:u.id,email:u.email,version:0})
  const response=await service.emailLink('RESET',u.email)
  assert.deepEqual(await service.emailLink('RESET','google@example.com'),response)
  assert.deepEqual(await service.emailLink('RESET','missing@example.com'),response)
  const expired=messages[0].token;links.get(tokenDigest(expired)).expiresAt=new Date(0)
  await assert.rejects(finish(service,'RESET',expired),/Invalid/)
  await service.emailLink('RESET',u.email);await service.emailLink('RESET',u.email)
  const second=messages[1].token,third=messages[2].token
  await finish(service,'RESET',second,replacement)
  assert.equal(users.get(u.email).sessionVersion,1)
  await assert.rejects(strategy.validate({sub:u.id,email:u.email,version:0}),/Unauthorized/)
  await assert.rejects(strategy.validate({sub:u.id,email:u.email}),/Unauthorized/)
  await strategy.validate({sub:u.id,email:u.email,version:1})
  await assert.rejects(finish(service,'RESET',third,password),/Invalid/)
  await assert.rejects(service.login({email:u.email,password}),/incorrect/)
  assert.equal((await service.login({email:u.email,password:replacement})).sessionVersion,1)
  assert.ok(messages.some(m=>m.changed))
})

test('Google users add a password only with mailbox proof and same authenticated account',async()=>{
  enableMail()
  const {service,add,messages}=memory()
  const google=add('google@example.com',true), other=add('other@example.com',true)
  await service.emailLink('SETUP',google.email,other.id)
  assert.equal(messages.length,0)
  await service.emailLink('SETUP',google.email,google.id)
  const token=messages[0].token
  await assert.rejects(finish(service,'SETUP',token,password,other.id),/Invalid/)
  await assert.rejects(finish(service,'SETUP',token),/Invalid/)
  await finish(service,'SETUP',token,password,google.id)
  const status=await service.status(google.id)
  assert.equal(status.googleLinked,true);assert.equal(status.passwordSet,true)
  assert.equal((await service.login({email:google.email,password})).id,google.id)
})

test('rate limiting and missing email configuration are enforced',async()=>{
  enableMail()
  const {service}=memory()
  for(let i=0;i<3;i++) await service.emailLink('REGISTER','limit@example.com')
  await assert.rejects(service.emailLink('REGISTER','limit@example.com'),/Too many attempts/)
  delete process.env.RESEND_API_KEY
  await assert.rejects(service.emailLink('REGISTER','other@example.com'),/not configured/)
})

test('mail sender uses only the configured provider, and sends tokens in fragment rather than query',async()=>{
  enableMail()
  const original=global.fetch;let req
  global.fetch=async (url,init)=>{req={url,init};return {ok:true}}
  try{
    const token=newPasswordToken()
    await new AuthMailService().sendLink('person@example.com','REGISTER',token)
    assert.equal(req.url,'https://api.resend.com/emails')
    const body=JSON.parse(req.init.body)
    assert.deepEqual(body.to,['person@example.com'])
    assert.match(body.text,new RegExp('#mode=register&token='+token))
    assert.equal(req.init.headers.Authorization,'Bearer fake-test-key')
  } finally {global.fetch=original}
})

test('HTTP password login creates HttpOnly cookie and protected setup requires a session',async()=>{
  const {Test}=require('@nestjs/testing')
  const {AuthModule}=require('../dist/auth/auth.module.js')
  const {PrismaModule}=require('../dist/prisma/prisma.module.js')
  const {PrismaService}=require('../dist/prisma/prisma.service.js')
  enableMail()
  const {service,prisma,add}=memory()
  const user=add('http@example.com',true)
  user.passwordCredential={hash:await hashPassword(password)}
  const moduleRef=await Test.createTestingModule({imports:[PrismaModule,AuthModule]})
    .overrideProvider(PrismaService).useValue(prisma).overrideProvider(PasswordService).useValue(service).compile()
  const app=moduleRef.createNestApplication({logger:false})
  app.setGlobalPrefix('api')
  await app.listen(0,'127.0.0.1')
  try {
    const base=(await app.getUrl())+'/api/auth'
    const post=(path,body,cookie)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)})
    assert.equal((await post('/password/setup',{})).status,401)
    assert.equal((await post('/password/login',{email:user.email,password:'wrong'})).status,401)
    const login=await post('/password/login',{email:user.email,password})
    assert.equal(login.status,201)
    assert.ok(user.lastLoginAt instanceof Date)
    assert.match(login.headers.get('set-cookie'),/HttpOnly/i)
    assert.match(login.headers.get('set-cookie'),/Path=\/api/i)
    const cookie=login.headers.get('set-cookie').split(';')[0]
    const status=await fetch(base+'/password/status',{headers:{cookie}})
    assert.equal(status.status,200)
    assert.deepEqual(await status.json(),{email:user.email,passwordSet:true,googleLinked:true,demo:false,emailAvailable:true})
    user.accountStatus='SUSPENDED';user.sessionVersion++
    assert.equal((await fetch(base+'/session',{headers:{cookie}})).status,401)
    assert.equal((await post('/password/login',{email:user.email,password})).status,401)
    user.accountStatus='ACTIVE'; user.sessionVersion++
    assert.equal((await fetch(base+'/session',{headers:{cookie}})).status,401)
    const reactivated=await post('/password/login',{email:user.email,password})
    assert.equal(reactivated.status,201)
  } finally {await app.close()}
})

test('suspended users cannot request usable password changes or use links issued before suspension',async()=>{
  enableMail()
  const {service,add,messages,users}=memory()
  const user=add('suspend@example.com')
  user.passwordCredential={hash:await hashPassword(password)}
  await service.emailLink('RESET',user.email)
  const token=messages[0].token
  user.accountStatus='SUSPENDED';user.sessionVersion++
  await service.emailLink('RESET',user.email)
  assert.equal(messages.length,1)
  await assert.rejects(finish(service,'RESET',token,replacement),/Invalid/)
  await assert.rejects(service.login({email:user.email,password}),/incorrect/)
  const current=users.get(user.email);current.accountStatus='ACTIVE';current.sessionVersion++
  await assert.rejects(finish(service,'RESET',token,replacement),/Invalid/)
  assert.equal((await service.login({email:user.email,password})).id,user.id)
})
