import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type TaskInput = {
  clientName?: string
  title?: string
  taskDate?: string
  expectedWages?: string
  actualWages?: string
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

  async create(workspaceId: string, userId: string, input: TaskInput) {
    await this.assertMember(workspaceId, userId)
    if (!input.title?.trim() || !input.taskDate) throw new BadRequestException('Task title and date are required')
    return this.prisma.workTask.create({ data: {
      workspaceId,
      title: input.title.trim(),
      clientName: input.clientName?.trim() || null,
      taskDate: new Date(input.taskDate),
      expectedWages: input.expectedWages ? new Prisma.Decimal(input.expectedWages) : null,
      actualWages: input.actualWages ? new Prisma.Decimal(input.actualWages) : null,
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
    return this.prisma.workTask.update({ where: { id: taskId }, data: {
      title: input.title?.trim(),
      clientName: input.clientName === undefined ? undefined : input.clientName.trim() || null,
      taskDate: input.taskDate ? new Date(input.taskDate) : undefined,
      expectedWages: input.expectedWages === undefined ? undefined : input.expectedWages === '' ? null : new Prisma.Decimal(input.expectedWages),
      actualWages: input.actualWages === undefined ? undefined : input.actualWages === '' ? null : new Prisma.Decimal(input.actualWages),
      kilometres: input.kilometres === undefined ? undefined : input.kilometres === '' ? null : new Prisma.Decimal(input.kilometres),
      kilometreRate: input.kilometreRate === undefined ? undefined : input.kilometreRate === '' ? null : new Prisma.Decimal(input.kilometreRate),
      reimbursement: input.reimbursement === undefined ? undefined : input.reimbursement === '' ? null : new Prisma.Decimal(input.reimbursement),
      status: input.status,
      notes: input.notes === undefined ? undefined : input.notes.trim() || null,
    } })
  }
}
