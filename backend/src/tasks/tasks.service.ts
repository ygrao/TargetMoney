import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type TaskInput = {
  clientName?: string
  title?: string
  taskDate?: string
  expectedWages?: string
  actualWages?: string
  expectedHours?: string
  actualHours?: string
  payRateId?: string
  appliedPayRate?: string
  payType?: 'HOURLY'|'DAILY'|'PER_JOB'|'PER_KILOMETRE'
  workQuantity?: string
  kilometres?: string
  kilometreRate?: string
  reimbursement?: string
  status?: 'PLANNED' | 'COMPLETED' | 'CANCELLED'
  notes?: string
  receiptDate?: string
  receiptConfirmed?: boolean
  linkIncome?: boolean
}

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(workspaceId: string, userId: string) {
    const member = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } })
    if (!member) throw new ForbiddenException('You do not have access to this workspace')
  }

  async list(workspaceId: string, userId: string, from?: string, to?: string) {
    await this.assertMember(workspaceId, userId)
    return this.prisma.workTask.findMany({
      where: { workspaceId, ...(from || to ? { taskDate: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}) },
      orderBy: [{ taskDate: 'desc' }, { createdAt: 'desc' }],
      include:{transactions:{select:{id:true,status:true}}},
    })
  }

  private async resolveRate(workspaceId: string, input: TaskInput) {
    if (!input.payRateId) return null
    const rate = await this.prisma.jobPayRate.findFirst({ where: { id: input.payRateId, workspaceId, isActive: true } })
    if (!rate) throw new BadRequestException('Selected job pay rate was not found or is inactive')
    return rate
  }

  private async syncIncome(tx:Prisma.TransactionClient,task:Prisma.WorkTaskGetPayload<{}>) {
    const linked = await tx.transaction.findFirst({where:{workspaceId:task.workspaceId,taskId:task.id,type:'INCOME'},include:{payments:true}})
    const amount = (task.status==='COMPLETED'?task.actualWages:task.status==='PLANNED'?task.expectedWages:null) ?? new Prisma.Decimal(0)
    const paid = linked?.payments.reduce((n,p)=>n.add(p.amount),new Prisma.Decimal(0)) ?? new Prisma.Decimal(0)
    if (amount.lt(paid)) throw new BadRequestException('Work wages cannot be reduced below recorded receipts')
    if (amount.lte(0)) {if(linked) await tx.transaction.update({where:{id:linked.id},data:{status:'CANCELLED'}});return}
    const currencyCode = task.currencyCode ?? (await tx.workspace.findUnique({where:{id:task.workspaceId}}))?.defaultCurrency ?? 'AUD'
    if (linked && paid.gt(0) && linked.currencyCode!==currencyCode) throw new BadRequestException('Cannot change currency after receipt')
    const data = {description:task.title+(task.clientName?' – '+task.clientName:''),originalAmount:amount,currencyCode,transactionDate:task.taskDate,dueDate:task.receiptDate??task.taskDate,isConfirmed:task.receiptConfirmed,status:(paid.gte(amount)?'COMPLETED':paid.gt(0)?'PARTIAL':'EXPECTED') as Prisma.TransactionCreateInput['status']}
    if (linked) await tx.transaction.update({where:{id:linked.id},data})
    else await tx.transaction.create({data:{...data,workspaceId:task.workspaceId,taskId:task.id,type:'INCOME'}})
  }
  async create(workspaceId: string, userId: string, input: TaskInput) {
    await this.assertMember(workspaceId, userId)
    if (!input.title?.trim() || !input.taskDate) throw new BadRequestException('Task title and date are required')
    const savedRate = await this.resolveRate(workspaceId, input)
    const payType = input.payType ?? savedRate?.payType
    const appliedRate = input.appliedPayRate !== undefined ? new Prisma.Decimal(input.appliedPayRate) : savedRate?.rate
    const expectedHours = input.expectedHours !== undefined && input.expectedHours !== '' ? new Prisma.Decimal(input.expectedHours) : null
    const actualHours = input.actualHours !== undefined && input.actualHours !== '' ? new Prisma.Decimal(input.actualHours) : null
    const calculatedExpected = input.expectedWages ? new Prisma.Decimal(input.expectedWages) : (payType === 'HOURLY' && appliedRate && expectedHours ? appliedRate.mul(expectedHours) : (payType === 'PER_JOB' && appliedRate ? appliedRate : null))
    const calculatedActual = input.actualWages ? new Prisma.Decimal(input.actualWages) : (payType === 'HOURLY' && appliedRate && actualHours ? appliedRate.mul(actualHours) : payType === 'PER_JOB' && input.status==='COMPLETED' && appliedRate ? appliedRate : null)
    const workspace=await this.prisma.workspace.findUnique({where:{id:workspaceId}})
    return this.prisma.$transaction(async tx=>{const task=await tx.workTask.create({ data: {
      workspaceId,
      title: input.title!.trim(),
      clientName: input.clientName?.trim() || null,
      taskDate: new Date(input.taskDate!),
      receiptDate:input.receiptDate?new Date(input.receiptDate):null,receiptConfirmed:input.receiptConfirmed??false,currencyCode:savedRate?.currencyCode??workspace?.defaultCurrency??"AUD",
      expectedWages: calculatedExpected,
      actualWages: calculatedActual,
      expectedHours,
      actualHours,
      payRateId: savedRate?.id ?? null,
      payType: payType ?? null,
      appliedPayRate: appliedRate ?? null,
      workQuantity: input.workQuantity ? new Prisma.Decimal(input.workQuantity) : null,
      kilometres: input.kilometres ? new Prisma.Decimal(input.kilometres) : null,
      kilometreRate: input.kilometreRate ? new Prisma.Decimal(input.kilometreRate) : null,
      reimbursement: input.reimbursement ? new Prisma.Decimal(input.reimbursement) : null,
      status: input.status ?? 'PLANNED',
      notes: input.notes?.trim() || null,
    } });await this.syncIncome(tx,task);return task},{isolationLevel:Prisma.TransactionIsolationLevel.Serializable})
  }

  async update(workspaceId: string, userId: string, taskId: string, input: TaskInput) {
    await this.assertMember(workspaceId, userId)
    const task = await this.prisma.workTask.findFirst({ where: { id: taskId, workspaceId } })
    if (!task) throw new NotFoundException('Task not found')
    const savedRate = input.payRateId && input.payRateId!==task.payRateId ? await this.resolveRate(workspaceId, input) : null
    const appliedRate = input.appliedPayRate !== undefined ? (input.appliedPayRate === '' ? null : new Prisma.Decimal(input.appliedPayRate)) : savedRate?.rate ?? task.appliedPayRate
    const payType = input.payType ?? savedRate?.payType ?? task.payType
    const expectedHours = input.expectedHours === undefined ? task.expectedHours : input.expectedHours === '' ? null : new Prisma.Decimal(input.expectedHours)
    const actualHours = input.actualHours === undefined ? task.actualHours : input.actualHours === '' ? null : new Prisma.Decimal(input.actualHours)
    const recalcExpected=input.appliedPayRate!==undefined||input.expectedHours!==undefined||!!savedRate
    const recalcActual=input.appliedPayRate!==undefined||input.actualHours!==undefined||!!savedRate
    const expectedWages = input.expectedWages !== undefined ? (input.expectedWages === '' ? null : new Prisma.Decimal(input.expectedWages)) : recalcExpected ? (payType === 'HOURLY' && appliedRate && expectedHours ? appliedRate.mul(expectedHours) : payType === 'PER_JOB' && appliedRate ? appliedRate : null) : undefined
    const actualWages = input.actualWages !== undefined ? (input.actualWages === '' ? null : new Prisma.Decimal(input.actualWages)) : recalcActual ? (payType === 'HOURLY' && appliedRate && actualHours ? appliedRate.mul(actualHours) : payType==='PER_JOB' && appliedRate && (input.status??task.status)==='COMPLETED'?appliedRate:null) : undefined
    return this.prisma.$transaction(async tx=>{const updated=await tx.workTask.update({ where: { id: taskId }, data: {
      title: input.title?.trim(),
      clientName: input.clientName === undefined ? undefined : input.clientName.trim() || null,
      taskDate: input.taskDate ? new Date(input.taskDate) : undefined,
      receiptDate:input.receiptDate?new Date(input.receiptDate):undefined,receiptConfirmed:input.receiptConfirmed,currencyCode:savedRate?.currencyCode,
      expectedWages,
      actualWages,
      expectedHours,
      actualHours,
      payRateId: input.payRateId === undefined ? undefined : savedRate?.id ?? (input.payRateId===task.payRateId?task.payRateId:null),
      payType: input.payType ?? savedRate?.payType,
      appliedPayRate: input.appliedPayRate === undefined && !savedRate ? undefined : appliedRate,
      workQuantity: input.workQuantity === undefined ? undefined : input.workQuantity === '' ? null : new Prisma.Decimal(input.workQuantity),
      kilometres: input.kilometres === undefined ? undefined : input.kilometres === '' ? null : new Prisma.Decimal(input.kilometres),
      kilometreRate: input.kilometreRate === undefined ? undefined : input.kilometreRate === '' ? null : new Prisma.Decimal(input.kilometreRate),
      reimbursement: input.reimbursement === undefined ? undefined : input.reimbursement === '' ? null : new Prisma.Decimal(input.reimbursement),
      status: input.status,
      notes: input.notes === undefined ? undefined : input.notes.trim() || null,
    } }); const linked=await tx.transaction.findFirst({where:{workspaceId,taskId,type:'INCOME'}});if(linked||input.linkIncome) await this.syncIncome(tx,updated);return updated},{isolationLevel:Prisma.TransactionIsolationLevel.Serializable})
  }
}
