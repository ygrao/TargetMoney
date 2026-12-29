const test = require('node:test')
const assert = require('node:assert/strict')
const { Prisma } = require('@prisma/client')
const { buildAccountLedger } = require('../dist/accounts/account-ledger.js')
const { AccountsService } = require('../dist/accounts/accounts.service.js')
const { TransactionsService } = require('../dist/transactions/transactions.service.js')
const D = value => new Prisma.Decimal(value)
const date = day => new Date('2026-12-'+day+'T00:00:00Z')
const account = (currentBalance = 5200) => ({id:'bank',currencyCode:'AUD',openingBalance:D(5000),currentBalance:D(currentBalance),isArchived:true})
const tx = (id,type,status,amount,day, payments=[], extras={}) => ({id,type,status,originalAmount:D(amount),currencyCode:'AUD',transactionDate:date(day),description:id,accountId:'bank',payments,...extras})
const pay = (id,amount,day,accountId='bank') => ({id,amount:D(amount),currencyCode:'AUD',accountId,paidAt:date(day)})

test('ledger shows individual receipts and expenses, planned future receipts do not change balance',()=>{
  const result = buildAccountLedger(account(),[
    tx('job','INCOME','COMPLETED',400,'10',[pay('p1',100,'10'),pay('p2',300,'11')]),
    tx('fuel','EXPENSE','COMPLETED',200,'12',[pay('p3',200,'12')]),
    tx('expected','INCOME','EXPECTED',900,'25',[],{isConfirmed:true}),
  ])
  assert.equal(result.reconciled,true)
  assert.equal(result.ledgerBalance,'5200')
  assert.equal(result.rows.find(r=>r.id==='p3').runningBalance,'5200')
  assert.equal(result.rows.find(r=>r.id==='expected:pending').runningBalance,null)
  assert.equal(result.rows.find(r=>r.id==='p1').runningBalance,'5100')
})
test('ledger only counts payments made via this account even when another account was nominated',()=>{
  const result = buildAccountLedger(account(5050),[
    tx('mixed','INCOME','PARTIAL',200,'10',[pay('p1',50,'11'),pay('p2',30,'12','cash')],{accountId:'cash'}),
  ])
  assert.equal(result.reconciled,true)
  assert.deepEqual(result.rows.map(r=>r.id),['p1'])
})
test('loan repayment and inbound and outbound transfers are represented correctly',()=>{
  const result=buildAccountLedger(account(4950),[
    tx('loan','LOAN_REPAYMENT','COMPLETED',50,'10',[pay('p1',50,'10')]),
    tx('out','TRANSFER','COMPLETED',100,'11',[],{destinationAccountId:'cash'}),
    tx('in','TRANSFER','COMPLETED',100,'12',[],{accountId:'cash',destinationAccountId:'bank'})
  ])
  assert.equal(result.reconciled,true);assert.equal(result.ledgerBalance,'4950')
})
test('incomplete historical movement is disclosed',()=>{
  assert.equal(buildAccountLedger(account(5100),[]).reconciled,false)
})
test('archived list is opt-in and restore is scoped to workspace',async()=>{
  let listWhere,findWhere,updateData
  const db={workspaceMember:{findUnique:async()=>({})},workspace:{findUnique:async()=>({id:'ws',type:'PERSONAL',members:[{id:'m',userId:'user',role:'OWNER',user:{id:'user',email:'owner@example.com',accountStatus:'ACTIVE',subscription:null}}]})},account:{
    count:async()=>0,findMany:async({where})=>{listWhere=where;return []},
    findFirst:async({where})=>{findWhere=where;return account()},
    update:async({data})=>{updateData=data;return {...account(),...data}}
  }}
  db.$transaction=async f=>f(db)
  const service=new AccountsService(db)
  await service.list('ws','user')
  assert.deepEqual(listWhere,{workspaceId:'ws',isArchived:false})
  await service.list('ws','user',true)
  assert.deepEqual(listWhere,{workspaceId:'ws'})
  assert.equal((await service.restore('ws','bank','user')).isArchived,false)
  assert.deepEqual(findWhere,{id:'bank',workspaceId:'ws'})
  assert.deepEqual(updateData,{isArchived:false})
})
test('account history rejects non-members before querying accounts',async()=>{
  let queried=false
  const service=new AccountsService({workspaceMember:{findUnique:async()=>null},account:{findFirst:async()=>{queried=true}}})
  await assert.rejects(()=>service.history('ws','bank','outsider'),/access/)
  assert.equal(queried,false)
})
test('confirmed expected income is saved without creating payments or changing the balance; paid expense decrements once',async()=>{
  let delta=D(0),payments=0,created
  const prisma={workspaceMember:{findUnique:async()=>({})},account:{findFirst:async()=>({currencyCode:'AUD'})},$transaction:async fn=>fn({
    transaction:{create:async({data})=>{created={id:'t',...data};return created}},
    transactionPayment:{create:async()=>{payments++}},
    account:{update:async({data})=>{delta=delta.add(data.currentBalance.increment)}}
  })}
  const service=new TransactionsService(prisma)
  const common={description:'Test',amount:'200',currency:'AUD',accountId:'bank',transactionDate:'2026-12-27'}
  const expected=await service.create('ws','user',{...common,type:'INCOME',status:'EXPECTED',isConfirmed:true})
  assert.equal(created.isConfirmed,true)
  assert.equal(expected.remainingAmount,'200')
  assert.equal(payments,0);assert.equal(delta.toString(),'0')
  const expense=await service.create('ws','user',{...common,type:'EXPENSE',status:'COMPLETED'})
  assert.equal(expense.remainingAmount,'0')
  assert.equal(payments,1);assert.equal(delta.toString(),'-200')
})
test('consolidated forecast includes opening funds and future confirmed receipts in both scenarios',async()=>{
  const { ForecastService }=require('../dist/forecast/forecast.service.js')
  const future=new Date(Date.now()+86400000*3)
  const mock={
    workspaceMember:{findUnique:async()=>({})},
    workspace:{findUnique:async()=>({reportingCurrency:'AUD',conversionMode:'HISTORICAL'})},
    account:{findMany:async()=>[{id:'bank',currencyCode:'AUD',openingBalance:D(5000),currentBalance:D(5200),openingDate:date('02'),payments:[]}]},
    transaction:{findMany:async query=>query.where.status?[{id:'expected',currencyCode:'AUD',type:'INCOME',status:'EXPECTED',isConfirmed:true,transactionDate:future,originalAmount:D(100),payments:[]}]:[]}
  }
  const result=await new ForecastService(mock).get('ws','user',7)
  assert.equal(result.reportingExpectedClosing,5300)
  assert.equal(result.reportingConservativeClosing,5300)
  assert.equal(result.currencies[0].openingBalance,5200)
})
test('currency summary reports the actual same-currency account balance',async()=>{
  const { CurrencyService }=require('../dist/currency/currency.service.js')
  const mock={workspaceMember:{findUnique:async()=>({})},workspace:{findUnique:async()=>({reportingCurrency:'AUD',conversionMode:'HISTORICAL'})},account:{findMany:async()=>[{...account(),name:'Bank',openingDate:date('02'),payments:[]}]}}
  assert.equal((await new CurrencyService(mock).summary('ws','user')).total,5200)
})
