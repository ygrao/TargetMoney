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
    })
  }

  private async resolveRate(workspaceId: string, input: TaskInput) {
    if (!input.payRateId) return null
    const rate = await this.prisma.jobPayRate.findFirst({ where: { id: input.payRateId, workspaceId, isActive: true } })
    if (!rate) throw new BadRequestException('Selected job pay rate was not found or is inactive')
    return rate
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
    const calculatedActual = input.actualWages ? new Prisma.Decimal(input.actualWages) : (payType === 'HOURLY' && appliedRate && actualHours ? appliedRate.mul(actualHours) : null)
    return this.prisma.workTask.create({ data: {
      workspaceId,
      title: input.title.trim(),
      clientName: input.clientName?.trim() || null,
      taskDate: new Date(input.taskDate),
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
    } })
  }

  async update(workspaceId: string, userId: string, taskId: string, input: TaskInput) {
    await this.assertMember(workspaceId, userId)
    const task = await this.prisma.workTask.findFirst({ where: { id: taskId, workspaceId } })
    if (!task) throw new NotFoundException('Task not found')
    const savedRate = input.payRateId ? await this.resolveRate(workspaceId, input) : null
    const appliedRate = input.appliedPayRate !== undefined ? (input.appliedPayRate === '' ? null : new Prisma.Decimal(input.appliedPayRate)) : savedRate?.rate
    const payType = input.payType ?? savedRate?.payType ?? task.payType
    const expectedHours = input.expectedHours === undefined ? task.expectedHours : input.expectedHours === '' ? null : new Prisma.Decimal(input.expectedHours)
    const actualHours = input.actualHours === undefined ? task.actualHours : input.actualHours === '' ? null : new Prisma.Decimal(input.actualHours)
    const expectedWages = input.expectedWages !== undefined ? (input.expectedWages === '' ? null : new Prisma.Decimal(input.expectedWages)) : (payType === 'HOURLY' && appliedRate && expectedHours ? appliedRate.mul(expectedHours) : payType === 'PER_JOB' && appliedRate ? appliedRate : undefined)
    const actualWages = input.actualWages !== undefined ? (input.actualWages === '' ? null : new Prisma.Decimal(input.actualWages)) : (payType === 'HOURLY' && appliedRate && actualHours ? appliedRate.mul(actualHours) : undefined)
    return this.prisma.workTask.update({ where: { id: taskId }, data: {
      title: input.title?.trim(),
      clientName: input.clientName === undefined ? undefined : input.clientName.trim() || null,
      taskDate: input.taskDate ? new Date(input.taskDate) : undefined,
      expectedWages,
      actualWages,
      expectedHours,
      actualHours,
      payRateId: input.payRateId === undefined ? undefined : savedRate?.id ?? null,
      payType: input.payType ?? savedRate?.payType,
      appliedPayRate: input.appliedPayRate === undefined && !savedRate ? undefined : appliedRate,
      workQuantity: input.workQuantity === undefined ? undefined : input.workQuantity === '' ? null : new Prisma.Decimal(input.workQuantity),
      kilometres: input.kilometres === undefined ? undefined : input.kilometres === '' ? null : new Prisma.Decimal(input.kilometres),
      kilometreRate: input.kilometreRate === undefined ? undefined : input.kilometreRate === '' ? null : new Prisma.Decimal(input.kilometreRate),
      reimbursement: input.reimbursement === undefined ? undefined : input.reimbursement === '' ? null : new Prisma.Decimal(input.reimbursement),
      status: input.status,
      notes: input.notes === undefined ? undefined : input.notes.trim() || null,
    } })
  }
}
