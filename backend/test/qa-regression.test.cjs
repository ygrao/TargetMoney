const test=require('node:test')
const assert=require('node:assert/strict')
const {Prisma}=require('@prisma/client')
const D=x=>new Prisma.Decimal(x)
const member={findUnique:async()=>({})}
const day=n=>new Date(Date.UTC(2026,11,n,12))
const tx=(id,type,currency,amount,date,payments=[],extra={})=>({id,workspaceId:'ws',type,currencyCode:currency,originalAmount:D(amount),transactionDate:date,description:id,payments,status:'EXPECTED',...extra})
test('monthly actuals use payment dates and convert foreign receipts; loans remain separate',async()=>{
 const {ReportsService}=require('../dist/reports/reports.service.js')
 const rows=[tx('aud','INCOME','AUD',4200,day(5),[{amount:D(4200),paidAt:day(5)}],{status:'COMPLETED'}),tx('usd','INCOME','USD',200,day(5),[{amount:D(200),paidAt:day(5)}],{status:'COMPLETED'}),tx('future','EXPENSE','AUD',1000,new Date('2027-01-04'),[{amount:D(1000),paidAt:day(28)}],{status:'COMPLETED'}),tx('expense','EXPENSE','AUD',400,day(10),[{amount:D(400),paidAt:day(10)}],{status:'COMPLETED'})]
 const loanTx=tx('loan-payment','LOAN_REPAYMENT','AUD',500,day(28),[{amount:D(500),paidAt:day(28)}],{status:'COMPLETED'})
 const mock={workspaceMember:member,workspace:{findUnique:async()=>({id:'ws',type:'PERSONAL',members:[{id:'m',userId:'user',role:'OWNER',user:{id:'user',email:'owner@example.com',accountStatus:'ACTIVE',subscription:null}}],defaultCurrency:'AUD',reportingCurrency:'AUD',conversionMode:'HISTORICAL'})},transaction:{findMany:async()=>rows},workTask:{findMany:async()=>[]},loan:{findMany:async()=>[{id:'loan',name:'Loan',currencyCode:'AUD',originalAmount:D(10000),transactions:[loanTx]}]},exchangeRate:{findFirst:async({where})=>where.baseCurrency==='USD'&&where.quoteCurrency==='AUD'?{rate:D(1.5),effectiveAt:day(1)}:null}}
 const result=await new ReportsService(mock).summary('ws','user',day(1).toISOString(),day(31).toISOString())
 assert.equal(result.reportingTotals.incomeReceived,4500)
 assert.equal(result.reportingTotals.expensesPaid,1400)
 assert.equal(result.loanPaymentsReporting,500)
 assert.equal(result.netCashAfterLoans,2600)
 assert.equal(result.loans[0].outstandingAmount,9500)
})
test('loan repayments allocate to partially paid schedules and debit only once',async()=>{
 const {LoansService}=require('../dist/loans/loans.service.js')
 const s1=tx('s1','LOAN_REPAYMENT','AUD',500,day(29),[{amount:D(200),paidAt:day(28)}],{status:'PARTIAL',dueDate:day(29)})
 const s2=tx('s2','LOAN_REPAYMENT','AUD',500,day(30),[],{dueDate:day(30)})
 let delta=D(0),alloc=[],updates=[]
 const client={loan:{findFirst:async()=>({id:'loan',name:'Car',status:'ACTIVE',currencyCode:'AUD',originalAmount:D(10000),transactions:[s1,s2]})},account:{findFirst:async()=>({currencyCode:'AUD'}),update:async({data})=>{delta=delta.add(data.currentBalance.decrement)}},transaction:{update:async({where,data})=>updates.push([where.id,data.status])},transactionPayment:{create:async({data})=>alloc.push(data)}}
 const result=await new LoansService({workspaceMember:member,$transaction:async f=>f(client)}).repay('ws','user','loan',{amount:'500',accountId:'cash',paidAt:day(28).toISOString()})
 assert.deepEqual(alloc.map(p=>[p.transactionId,p.amount.toString(),p.accountId]),[['s1','300','cash'],['s2','200','cash']])
 assert.deepEqual(updates,[['s1','COMPLETED'],['s2','PARTIAL']])
 assert.equal(delta.toString(),'500')
 assert.equal(result.outstandingAmount,'9300')
})
test('new completed task creates outstanding income rather than cash',async()=>{
 const {TasksService}=require('../dist/tasks/tasks.service.js')
 let created,linked
 const client={workTask:{create:async({data})=>created={id:'task',...data}},transaction:{findFirst:async()=>null,create:async({data})=>linked=data}}
 const mock={workspaceMember:member,workspace:{findUnique:async()=>({defaultCurrency:'AUD'})},jobPayRate:{findFirst:async()=>({id:'rate',payType:'HOURLY',rate:D(40),currencyCode:'AUD'})},$transaction:async f=>f(client)}
 await new TasksService(mock).create('ws','user',{title:'Warehouse',taskDate:day(28).toISOString(),payRateId:'rate',expectedHours:'8',actualHours:'6',status:'COMPLETED'})
 assert.equal(created.expectedWages.toString(),'320');assert.equal(created.actualWages.toString(),'240')
 assert.equal(linked.originalAmount.toString(),'240');assert.equal(linked.status,'EXPECTED');assert.equal(linked.isConfirmed,false);assert.equal(linked.taskId,'task')
})
test('forecast lowest includes opening even when all later balances are higher',async()=>{
 const {ForecastService}=require('../dist/forecast/forecast.service.js')
 const date=new Date()
 const mock={workspaceMember:member,workspace:{findUnique:async()=>({reportingCurrency:'AUD',conversionMode:'HISTORICAL'})},account:{findMany:async()=>[{currencyCode:'AUD',currentBalance:D(3000),openingBalance:D(3000),openingDate:date,payments:[]}]},transaction:{findMany:async({where})=>where.status?[tx('receipt','INCOME','AUD',600,date,[],{isConfirmed:true})]:[]}}
 const result=await new ForecastService(mock).get('ws','user',7)
 assert.equal(result.currencies[0].expectedClosing,3600)
 assert.equal(result.currencies[0].expectedLowest,3000)
 assert.equal(result.reportingExpectedLowest,3000)
})
test('consolidated earnings requirement includes foreign account funds and retains native requirement',async()=>{
 const {TargetsService}=require('../dist/targets/targets.service.js')
 const due=new Date(Date.now()+86400000*7)
 const expense=tx('expense','EXPENSE','AUD',5550,due)
 const income=tx('income','INCOME','AUD',200,due,[],{isConfirmed:true})
 const mock={workspaceMember:member,workspace:{findUnique:async()=>({defaultCurrency:'AUD',reportingCurrency:'AUD',conversionMode:'CURRENT',workingDays:[1,2,3,4,5]})},earningsTarget:{findMany:async()=>[]},workTask:{findMany:async()=>[]},account:{findMany:async()=>[{currencyCode:'AUD',currentBalance:D(3000)},{currencyCode:'USD',currentBalance:D(1200)}]},transaction:{findMany:async({where})=>where.type?.in&&where.status?[expense]:where.type==='INCOME'&&where.status?.in?.includes('EXPECTED')?[income]:[]},exchangeRate:{findFirst:async({where})=>where.baseCurrency==='USD'?{rate:D(1.5),effectiveAt:new Date()}:null}}
 const result=await new TargetsService(mock).summary('ws','user')
 assert.equal(result.consolidatedRequirements[0].consolidatedRequired,2350)
 assert.equal(result.reportingRequirement.consolidatedRequired,550)
})
test('reconciliation moves old posted payments without another debit',async()=>{
 const {LoansService}=require('../dist/loans/loans.service.js')
 const source={id:'old',originalAmount:D(500),notes:null,payments:[{id:'p',accountId:'bank',amount:D(500),currencyCode:'AUD',paidAt:day(28)}]}
 const schedule=tx('s1','LOAN_REPAYMENT','AUD',500,day(29),[],{dueDate:day(29)})
 const moved=[],updates=[],deleted=[]
 const client={transaction:{findFirst:async()=>source,findMany:async()=>[schedule],update:async({where,data})=>updates.push([where.id,data])},transactionPayment:{create:async({data})=>{moved.push(data);return {...data,id:'moved'}},delete:async({where})=>deleted.push(where.id)}}
 const result=await new LoansService({workspaceMember:member,$transaction:async f=>f(client)}).reconcile('ws','user','loan','old')
 assert.equal(result.allocated,'500');assert.equal(moved[0].accountId,'bank');assert.equal(moved[0].paidAt.getTime(),day(28).getTime());assert.equal(moved[0].amount.toString(),'500')
 assert.deepEqual(deleted,['p']);assert.equal(updates[0][1].status,'COMPLETED');assert.equal(updates[1][1].status,'CANCELLED')
})

test('recurring schedule separates overdue instalments from upcoming dates and shows unpaid amounts',async()=>{
 const {ExpenseSchedulesService}=require('../dist/expense-schedules/expense-schedules.service.js')
 const relative=days=>{const d=new Date();d.setDate(d.getDate()+days);d.setHours(12,0,0,0);return d}
 const payment=(id,days,paid=0)=>({id,transactionDate:relative(days),dueDate:relative(days),originalAmount:D(350),payments:paid?[{amount:D(paid)}]:[]})
 const schedule={id:'utilities',isActive:false,transactions:[payment('past',-7,100),payment('settled',-2,350),payment('today',0),payment('next',7)]}
 const mock={workspaceMember:member,expenseSchedule:{findMany:async()=>[schedule]}}
 const [result]=await new ExpenseSchedulesService(mock).list('ws','user')
 assert.equal(result.overdueCount,1)
 assert.deepEqual(result.overdueTransactions.map(t=>[t.id,t.remainingAmount]),[['past','250']])
 assert.deepEqual(result.transactions.map(t=>[t.id,t.remainingAmount]),[['today','350'],['next','350']])
 assert.equal(result.overdueTransactions[0].dueDate.getTime(),schedule.transactions[0].dueDate.getTime())
})
