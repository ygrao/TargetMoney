const test = require('node:test')
const assert = require('node:assert/strict')
const { resolve } = require('node:path')
const { appUrl, sessionCookieOptions } = require('../dist/auth/app-origin.js')
const { allowedWriteOrigin } = require('../dist/auth/request-origin.js')
const { passwordLinkUrl } = require('../dist/auth/auth-mail.service.js')
const { frontendHosting } = require('../dist/frontend-hosting.js')
const { AuthController } = require('../dist/auth/auth.controller.js')
const { JwtStrategy } = require('../dist/auth/jwt.strategy.js')
const express = require('express')

function env(values) {
 const before = Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]))
 for(const [key,value] of Object.entries(values))value===undefined?delete process.env[key]:process.env[key]=value
 return ()=>{for(const [key,value] of Object.entries(before))value===undefined?delete process.env[key]:process.env[key]=value}
}

test('canonical origin, first-party cookie policy and OAuth/password redirects', async () => {
 const restore=env({APP_URL:undefined,RENDER_EXTERNAL_URL:'https://targetmoney-api.onrender.com',FRONTEND_URL:'https://targetmoney.onrender.com',NODE_ENV:'production'})
 try {
  assert.equal(appUrl(),'https://targetmoney-api.onrender.com')
  assert.deepEqual(sessionCookieOptions(),{httpOnly:true,secure:true,sameSite:'lax',path:'/api'})
  const url=new URL(passwordLinkUrl('RESET','test-token'))
  assert.equal(url.origin,appUrl()); assert.equal(url.pathname,'/auth/password'); assert.ok(url.hash.includes('token='))
  assert.equal(allowedWriteOrigin('POST',appUrl(),'tm_session=x',appUrl()),true)
  assert.equal(allowedWriteOrigin('POST','https://targetmoney.onrender.com','tm_session=x',appUrl()),false)
  const controller=new AuthController({sign:()=>'test-token'},{user:{updateMany:async()=>({count:1})}}, {})
  const req={user:{id:'u1',email:'user@example.com',sessionVersion:0}}
  let redirect,cookie
  await controller.googleCallback(req,{cookie:(name,value,options)=>cookie={name,value,options},redirect:url=>redirect=url})
  assert.equal(redirect,appUrl()+'/auth/callback')
  assert.equal(cookie.name,'tm_session')
  assert.equal(cookie.options.sameSite,'lax');assert.equal(cookie.options.httpOnly,true);assert.equal(cookie.options.secure,true)
  // A later custom domain can be configured without choosing an untrusted request host.
  process.env.APP_URL='https://my-target.example'
  assert.equal(appUrl(),'https://my-target.example')
 } finally {restore()}
})

test('session identity is fetched from authenticated database account, not caller data', async () => {
 const strategy=new JwtStrategy({user:{findUnique:async()=>({id:'u1',email:'real@example.com',name:'Real Name',accountStatus:'ACTIVE',sessionVersion:0})}})
 const user=await strategy.validate({sub:'u1',email:'forged@example.com',version:0})
 const controller=new AuthController({}, {}, {})
 assert.deepEqual(controller.session({user}),{authenticated:true,user:{id:'u1',email:'real@example.com',name:'Real Name'}})
})

test('same-origin host serves SPA and assets without swallowing API routes; bridge exposes public location only',async()=>{
 const restore=env({RENDER_EXTERNAL_URL:'https://targetmoney-api.onrender.com',FRONTEND_URL:'https://targetmoney.onrender.com',APP_URL:undefined})
 const app=express()
 app.use(frontendHosting(resolve(__dirname,'../../frontend/dist')))
 app.get('/api/private-test',(_req,res)=>res.status(401).json({message:'Unauthorized'}))
 const server=app.listen(0,'127.0.0.1')
 await new Promise(resolve=>server.once('listening',resolve))
 try {
  const base='http://127.0.0.1:'+server.address().port
  const root=await fetch(base);assert.equal(root.status,200);assert.equal(root.headers.get('cache-control'),'no-store')
  const html=await root.text();assert.match(html,/TargetMoney/)
  const asset=html.match(/src="(\/assets\/[^"]+\.js)"/)[1]
  const response=await fetch(base+asset);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/javascript/);assert.match(response.headers.get('cache-control'),/immutable/)
  for(const path of ['/auth/callback','/auth/password'])assert.equal((await fetch(base+path)).status,200)
  assert.equal((await fetch(base+'/api/private-test')).status,401)
  assert.equal((await fetch(base+'/api/nonexistent')).status,404)
  const bridge=await fetch(base+'/api/app-location',{headers:{Origin:'https://targetmoney.onrender.com'}})
  assert.equal(bridge.headers.get('access-control-allow-origin'),'https://targetmoney.onrender.com')
  assert.equal(bridge.headers.get('access-control-allow-credentials'),null)
  assert.deepEqual(await bridge.json(),{ready:true,url:'https://targetmoney-api.onrender.com'})
 }finally{await new Promise(resolve=>server.close(resolve));restore()}
})
