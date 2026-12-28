import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

@Injectable()
export class LoansService {
  constructor(private readonly prisma: PrismaService) {}

  private async member(workspaceId: string, userId: string) {
    const found = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!found) throw new ForbiddenException('You do not have access to this workspace')
  }

  async list(workspaceId: string, userId: string) {
    await this.member(workspaceId, userId)
    const loans = await this.prisma.loan.findMany({
      where: { workspaceId },
      include: { transactions: { include: { payments: true }, orderBy: { transactionDate: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    })
    return loans.map(loan => {
      const repaid = loan.transactions.reduce((sum, transaction) => {
        const paid = transaction.payments.reduce((part, payment) => part.add(payment.amount), new Prisma.Decimal(0))
        return sum.add(transaction.payments.length ? paid : transaction.status === 'COMPLETED' ? transaction.originalAmount : 0)
      }, new Prisma.Decimal(0))
      return { id: loan.id, name: loan.name, lender: loan.lender, originalAmount: loan.originalAmount.toString(), currencyCode: loan.currencyCode, startDate: loan.startDate, status: loan.status, repaidAmount: repaid.toString(), outstandingAmount: Prisma.Decimal.max(new Prisma.Decimal(0), loan.originalAmount.sub(repaid)).toString(), transactions: loan.transactions }
    })
  }

  async create(workspaceId: string, userId: string, input: { name: string; lender?: string; originalAmount: string; currencyCode: string; startDate: string }) {
    await this.member(workspaceId, userId)
    const amount = new Prisma.Decimal(input.originalAmount)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Loan amount must be greater than zero')
    const currencyCode = input.currencyCode.toUpperCase()
    if (!/^[A-Z]{3}$/.test(currencyCode)) throw new BadRequestException('Currency must be a three-letter code')
    const startDate = new Date(input.startDate)
    if (Number.isNaN(startDate.getTime())) throw new BadRequestException('Loan start date must be valid')
    return this.prisma.loan.create({ data: { workspaceId, name: input.name.trim(), lender: input.lender?.trim() || null, originalAmount: amount, currencyCode, startDate } })
  }

  async schedule(workspaceId: string, userId: string, loanId: string, input: { amount: string; dueDate: string }) {
    await this.member(workspaceId, userId)
    const amount = new Prisma.Decimal(input.amount)
    const dueDate = new Date(input.dueDate)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Scheduled repayment must be greater than zero')
    if (Number.isNaN(dueDate.getTime())) throw new BadRequestException('Repayment due date must be valid')
    if (dueDate <= new Date()) throw new BadRequestException('Scheduled repayment date must be in the future')
    const loan = await this.prisma.loan.findFirst({ where: { id: loanId, workspaceId }, include: { transactions: { include: { payments: true } } } })
    if (!loan) throw new NotFoundException('Loan not found')
    if (loan.status !== 'ACTIVE') throw new BadRequestException('This loan is not active')
    const paid = loan.transactions.reduce((sum, tx) => sum.add(tx.payments.length?tx.payments.reduce((part, payment) => part.add(payment.amount), new Prisma.Decimal(0)):tx.status==='COMPLETED'?tx.originalAmount:0), new Prisma.Decimal(0))
    const scheduled = loan.transactions.filter(tx => ['EXPECTED','PARTIAL','OVERDUE'].includes(tx.status)).reduce((sum, tx) => {
      const alreadyPaid = tx.payments.reduce((part, payment) => part.add(payment.amount), new Prisma.Decimal(0))
      return sum.add(Prisma.Decimal.max(new Prisma.Decimal(0), tx.originalAmount.sub(alreadyPaid)))
    }, new Prisma.Decimal(0))
    if (paid.add(scheduled).add(amount).gt(loan.originalAmount)) throw new BadRequestException('Scheduled repayments exceed the outstanding loan balance')
    return this.prisma.transaction.create({ data: {
      workspaceId, loanId, type: 'LOAN_REPAYMENT', status: 'EXPECTED', description: 'Scheduled repayment – ' + loan.name,
      originalAmount: amount, currencyCode: loan.currencyCode, transactionDate: dueDate, dueDate,
    } })
  }

  // Reallocate a previously posted standalone payment without changing cash or debt.
  async reconcile(workspaceId:string,userId:string,loanId:string,sourceId:string) {
    await this.member(workspaceId,userId)
    return this.prisma.$transaction(async tx=>{
      const source=await tx.transaction.findFirst({where:{id:sourceId,workspaceId,loanId,type:'LOAN_REPAYMENT',status:'COMPLETED',dueDate:null},include:{payments:true}})
      if(!source||!source.payments.length) throw new BadRequestException('No standalone repayment to reconcile')
      const pending=await tx.transaction.findMany({where:{workspaceId,loanId,type:'LOAN_REPAYMENT',status:{in:['EXPECTED','PARTIAL','OVERDUE']}},include:{payments:true},orderBy:[{dueDate:'asc'},{createdAt:'asc'}]})
      let allocated=new Prisma.Decimal(0)
      for(const payment of source.payments){
        let left=payment.amount
        for(const item of pending){
          const paid=item.payments.reduce((sum,p)=>sum.add(p.amount),new Prisma.Decimal(0))
          const amount=Prisma.Decimal.min(left,Prisma.Decimal.max(0,item.originalAmount.sub(paid)))
          if(amount.lte(0))continue
          const moved=await tx.transactionPayment.create({data:{transactionId:item.id,accountId:payment.accountId,amount,currencyCode:payment.currencyCode,exchangeRate:payment.exchangeRate,paidAt:payment.paidAt,reference:payment.reference}})
          item.payments.push(moved)
          await tx.transaction.update({where:{id:item.id},data:{status:paid.add(amount).gte(item.originalAmount)?'COMPLETED':'PARTIAL'}})
          left=left.sub(amount);allocated=allocated.add(amount)
          if(left.lte(0))break
        }
        if(left.eq(0)) await tx.transactionPayment.delete({where:{id:payment.id}})
        else if(left.lt(payment.amount)) await tx.transactionPayment.update({where:{id:payment.id},data:{amount:left}})
      }
      if(allocated.lte(0))throw new BadRequestException('No outstanding scheduled repayment to reconcile')
      const remaining=source.originalAmount.sub(allocated)
      await tx.transaction.update({where:{id:source.id},data:{originalAmount:Prisma.Decimal.max(0,remaining),status:remaining.lte(0)?'CANCELLED':'COMPLETED',notes:(source.notes??'')+' [Reconciled to scheduled repayments: '+allocated.toString()+']'}})
      return {allocated:allocated.toString()}
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable})
  }

  async repay(workspaceId: string, userId: string, loanId: string, input: { amount: string; accountId?: string; paidAt: string; reference?: string; scheduleId?: string }) {
    await this.member(workspaceId, userId)
    const amount = new Prisma.Decimal(input.amount)
    if (!amount.isFinite() || amount.lte(0)) throw new BadRequestException('Repayment amount must be greater than zero')
    const paidAt = new Date(input.paidAt)
    if (Number.isNaN(paidAt.getTime())) throw new BadRequestException('Repayment date must be valid')
    return this.prisma.$transaction(async tx => {
      const loan = await tx.loan.findFirst({ where: { id: loanId, workspaceId }, include: { transactions: { include: { payments: true } } } })
      if (!loan) throw new NotFoundException('Loan not found')
      if (loan.status !== 'ACTIVE') throw new BadRequestException('This loan is not active')
      const alreadyPaid = loan.transactions.reduce((sum, item) => sum.add(item.payments.length?item.payments.reduce((p, payment) => p.add(payment.amount), new Prisma.Decimal(0)):item.status==='COMPLETED'?item.originalAmount:0), new Prisma.Decimal(0))
      const outstanding = loan.originalAmount.sub(alreadyPaid)
      if (amount.gt(outstanding)) throw new BadRequestException('Repayment exceeds the outstanding loan balance')
      if (input.accountId) {
        const account = await tx.account.findFirst({ where: { id: input.accountId, workspaceId, isArchived: false } })
        if (!account) throw new NotFoundException('Account not found in this workspace')
        if (account.currencyCode !== loan.currencyCode) throw new BadRequestException('Repayment account currency must match loan currency')
      }
      const pending = loan.transactions.filter(item => ['EXPECTED','PARTIAL','OVERDUE'].includes(item.status)).sort((a,b)=>(a.dueDate ?? a.transactionDate).getTime()-(b.dueDate ?? b.transactionDate).getTime())
      if (input.scheduleId && !pending.some(item=>item.id===input.scheduleId)) throw new BadRequestException('Selected repayment is not outstanding')
      if (input.scheduleId) pending.sort((a,b)=>a.id===input.scheduleId?-1:b.id===input.scheduleId?1:0)
      let remaining = amount
      const allocations = []
      for (const item of pending) {
        if (remaining.lte(0)) break
        const paid = item.payments.reduce((sum,p)=>sum.add(p.amount),new Prisma.Decimal(0))
        const applied = Prisma.Decimal.min(remaining,Prisma.Decimal.max(0,item.originalAmount.sub(paid)))
        if (applied.lte(0)) continue
        await tx.transactionPayment.create({data:{transactionId:item.id,accountId:input.accountId || null,amount:applied,currencyCode:loan.currencyCode,paidAt,reference:input.reference?.trim() || null}})
        await tx.transaction.update({where:{id:item.id},data:{status:paid.add(applied).gte(item.originalAmount)?'COMPLETED':'PARTIAL'}})
        allocations.push({transactionId:item.id,amount:applied.toString()})
        remaining = remaining.sub(applied)
      }
      if (remaining.gt(0)) {
        const record = await tx.transaction.create({ data: { workspaceId, accountId: input.accountId || null, loanId, type: 'LOAN_REPAYMENT', status: 'COMPLETED', description: 'Repayment – '+loan.name, originalAmount: remaining, currencyCode: loan.currencyCode, transactionDate: paidAt, notes: input.reference?.trim() || null } })
        await tx.transactionPayment.create({ data: { transactionId: record.id, accountId: input.accountId || null, amount:remaining, currencyCode: loan.currencyCode, paidAt, reference: input.reference?.trim() || null } })
        allocations.push({transactionId:record.id,amount:remaining.toString()})
      }
      if (input.accountId) await tx.account.update({ where: { id: input.accountId }, data: { currentBalance: { decrement: amount } } })
      const newRepaid = alreadyPaid.add(amount)
      const fullyRepaid = newRepaid.gte(loan.originalAmount)
      if (fullyRepaid) {
        await tx.transaction.updateMany({ where: { loanId, type: 'LOAN_REPAYMENT', status: { in: ['EXPECTED','PARTIAL','OVERDUE'] } }, data: { status: 'CANCELLED' } })
      }
      if (fullyRepaid) await tx.loan.update({ where: { id: loanId }, data: { status: 'PAID_OFF' } })
      return { allocations, repaidAmount: newRepaid.toString(), outstandingAmount: Prisma.Decimal.max(new Prisma.Decimal(0), loan.originalAmount.sub(newRepaid)).toString(), status: fullyRepaid ? 'PAID_OFF' : 'ACTIVE' }
    }, {isolationLevel: Prisma.TransactionIsolationLevel.Serializable})
  }
}
