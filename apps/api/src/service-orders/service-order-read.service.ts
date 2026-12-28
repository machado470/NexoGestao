import { BILLABLE_TREATMENTS, isBillableTreatment } from '../common/billing-treatment'
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, ServiceOrderStatus } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'

type FinancialSummary = {
  hasCharge: boolean
  chargeId: string | null
  chargeStatus: 'PENDING' | 'PAID' | 'OVERDUE' | 'CANCELED' | null
  chargeAmountCents: number | null
  chargeDueDate: Date | null
  paidAt: Date | null
}

export type ServiceOrderOperationalDecision = {
  isOverdue: boolean
  overdueDays: number
  isStalled: boolean
  chargeOverdue: boolean
  operationalStatus: 'NORMAL' | 'ATENÇÃO' | 'RISCO'
  priority: 'P0' | 'P1' | 'P2' | 'P3'
  riskLabel: string
  nextAction: { type: 'start' | 'complete' | 'charge' | 'edit' | 'select'; label: string; reason: string }
}

export function resolveServiceOrderOperationalDecision(input: {
  status: ServiceOrderStatus; assignedToPersonId?: string | null; dueDate?: Date | null
  scheduledFor?: Date | null; financialSummary: FinancialSummary; now?: Date; billingTreatment?: string
}): ServiceOrderOperationalDecision {
  const now = input.now ?? new Date()
  const deadline = input.dueDate ?? input.scheduledFor ?? null
  const active = ['OPEN', 'ASSIGNED', 'IN_PROGRESS'].includes(input.status)
  const isOverdue = Boolean(deadline && active && deadline.getTime() < now.getTime())
  const overdueDays = isOverdue && deadline ? Math.max(1, Math.ceil((now.getTime() - deadline.getTime()) / 86_400_000)) : 0
  const isStalled = input.status === 'IN_PROGRESS' && !deadline
  const chargeDueDate = input.financialSummary.chargeDueDate
  const chargeOverdue = input.financialSummary.chargeStatus === 'OVERDUE' || Boolean(input.financialSummary.chargeStatus === 'PENDING' && chargeDueDate && chargeDueDate.getTime() < now.getTime())
  const withoutOwner = !input.assignedToPersonId && active
  const doneWithoutCharge = input.status === 'DONE' && !input.financialSummary.hasCharge && isBillableTreatment(input.billingTreatment)
  const pendingCoverage = input.status === 'DONE' && input.billingTreatment === 'RETURN_PENDING'
  let nextAction: ServiceOrderOperationalDecision['nextAction']
  if (isOverdue) nextAction = input.status === 'IN_PROGRESS' ? { type: 'complete', label: 'Concluir ou replanejar', reason: 'Prazo vencido' } : { type: 'start', label: 'Iniciar agora', reason: 'Atrasada sem execução' }
  else if (withoutOwner) nextAction = { type: 'edit', label: 'Definir responsável', reason: 'Sem responsável' }
  else if (pendingCoverage) nextAction = { type: 'select', label: 'Definir cobertura do retorno', reason: 'Decisão comercial pendente' }
  else if (doneWithoutCharge) nextAction = { type: 'charge', label: 'Gerar cobrança', reason: 'Concluída sem cobrança' }
  else if (chargeOverdue) nextAction = { type: 'select', label: 'Cobrar cliente', reason: 'Cobrança vencida vinculada' }
  else if (input.status === 'OPEN' || input.status === 'ASSIGNED') nextAction = { type: 'start', label: 'Iniciar', reason: 'Pronta para execução' }
  else if (input.status === 'IN_PROGRESS') nextAction = { type: 'complete', label: 'Concluir', reason: 'Execução em andamento' }
  else if (input.status === 'DONE') nextAction = { type: 'select', label: 'Abrir detalhe', reason: input.billingTreatment === 'RETURN_COVERED' ? 'Cobertura sem cobrança aprovada' : 'Execução concluída' }
  else nextAction = { type: 'select', label: 'Revisar O.S.', reason: 'Dados incompletos' }
  const riskLabel = pendingCoverage ? 'Decisão de cobertura pendente' : isOverdue ? 'Atrasada' : doneWithoutCharge ? 'Alerta: concluída sem cobrança' : chargeOverdue ? 'Cobrança vencida vinculada' : withoutOwner ? 'Sem responsável' : isStalled ? 'Em risco: sem prazo' : 'Sem bloqueio crítico'
  const operationalStatus = isOverdue || doneWithoutCharge || chargeOverdue ? 'RISCO' as const : pendingCoverage || withoutOwner || isStalled ? 'ATENÇÃO' as const : 'NORMAL' as const
  const priority = isOverdue || doneWithoutCharge || chargeOverdue ? 'P0' as const : pendingCoverage || withoutOwner || isStalled ? 'P1' as const : active ? 'P2' as const : 'P3' as const
  return { isOverdue, overdueDays, isStalled, chargeOverdue, operationalStatus, priority, riskLabel, nextAction }
}

function parseOptionalDate(label: string, value?: string): Date | null {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw) return null
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) throw new BadRequestException(`${label} inválido (use ISO)`)
  return parsed
}

function isStatus(v: any): v is ServiceOrderStatus {
  return ['OPEN', 'ASSIGNED', 'IN_PROGRESS', 'DONE', 'CANCELED'].includes(v)
}

const assignedOrderFields = {
  id: true,
  title: true,
  status: true,
  priority: true,
  scheduledFor: true,
} satisfies Prisma.ServiceOrderSelect

const assignedPageSize = 25

@Injectable()
export class ServiceOrderReadService {
  constructor(private readonly prisma: PrismaService) {}

  async listAssigned(orgId: string, personId: string, page: number) {
    if (!Number.isInteger(page) || page < 1 || page > 10_000) {
      throw new BadRequestException('Página inválida.')
    }
    const orders = await this.prisma.serviceOrder.findMany({
      where: { orgId, assignedToPersonId: personId },
      select: assignedOrderFields,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * assignedPageSize,
      take: assignedPageSize + 1,
    })
    return {
      items: orders.slice(0, assignedPageSize),
      nextPage: orders.length > assignedPageSize && page < 10_000 ? page + 1 : null,
    }
  }

  async getAssigned(orgId: string, personId: string, id: string) {
    const order = await this.prisma.serviceOrder.findFirst({
      where: { id, orgId, assignedToPersonId: personId },
      select: { ...assignedOrderFields, description: true },
    })
    if (!order) throw new NotFoundException('O.S. não encontrada')
    return order
  }


  private buildFinancialSummary(charge?: { id: string; status: 'PENDING' | 'PAID' | 'OVERDUE' | 'CANCELED'; amountCents: number; dueDate: Date; paidAt: Date | null } | null): FinancialSummary {
    if (!charge) return { hasCharge: false, chargeId: null, chargeStatus: null, chargeAmountCents: null, chargeDueDate: null, paidAt: null }
    return { hasCharge: true, chargeId: charge.id, chargeStatus: charge.status, chargeAmountCents: charge.amountCents, chargeDueDate: charge.dueDate, paidAt: charge.paidAt ?? null }
  }

  private async attachFinancialSummary<T extends { id: string }>(orgId: string, serviceOrders: T[]) {
    if (serviceOrders.length === 0) return []
    const charges = await this.prisma.charge.findMany({
      where: { orgId, serviceOrderId: { in: serviceOrders.map(item => item.id) } },
      select: { id: true, serviceOrderId: true, status: true, amountCents: true, dueDate: true, paidAt: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    })
    const priority = { OVERDUE: 4, PENDING: 3, PAID: 2, CANCELED: 1 }
    const selected = new Map<string, typeof charges[number]>()
    for (const charge of charges) {
      if (!charge.serviceOrderId) continue
      const current = selected.get(charge.serviceOrderId)
      if (!current || priority[charge.status] > priority[current.status]) selected.set(charge.serviceOrderId, charge)
    }
    return serviceOrders.map(serviceOrder => {
      const financialSummary = this.buildFinancialSummary(selected.get(serviceOrder.id) ?? null)
      const order = serviceOrder as T & { status: ServiceOrderStatus; assignedToPersonId?: string | null; dueDate?: Date | null; scheduledFor?: Date | null; billingTreatment?: string }
      const { billingTreatment: _private, ...publicOrder } = order
      return { ...publicOrder, financialSummary, operationalDecision: resolveServiceOrderOperationalDecision({ status: order.status, assignedToPersonId: order.assignedToPersonId, dueDate: order.dueDate, scheduledFor: order.scheduledFor, billingTreatment: order.billingTreatment, financialSummary }) }
    })
  }

  async list(orgId: string, filters: { status?: ServiceOrderStatus; id?: string; appointmentId?: string; customerId?: string; assignedToPersonId?: string; from?: string; to?: string; page?: number; limit?: number; search?: string; operationalFilter?: string; priorityFilter?: string; deadlineFilter?: string; unassigned?: string }) {
    if (!orgId) throw new BadRequestException('orgId é obrigatório')
    const page = filters.page == null ? 1 : Number(filters.page)
    const requestedLimit = filters.limit == null ? 20 : Number(filters.limit)
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000 || !Number.isSafeInteger(requestedLimit) || requestedLimit < 1) throw new BadRequestException('Página e limite devem ser inteiros positivos')
    const limit = Math.min(requestedLimit, 100)
    const now = new Date()
    const active: Prisma.ServiceOrderWhereInput = { status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] } }
    const overdue: Prisma.ServiceOrderWhereInput = { AND: [active, { OR: [{ dueDate: { not: null, lt: now } }, { dueDate: null, scheduledFor: { not: null, lt: now } }] }] }
    const withoutCharge: Prisma.ServiceOrderWhereInput = { status: 'DONE', billingTreatment: { in: [...BILLABLE_TREATMENTS] }, charges: { none: { orgId } } }
    const chargeOverdue: Prisma.ServiceOrderWhereInput = { charges: { some: { OR: [{ status: 'OVERDUE' }, { status: 'PENDING', dueDate: { lt: now } }] } } }
    const withoutOwner: Prisma.ServiceOrderWhereInput = { ...active, assignedToPersonId: null }
    const stalled: Prisma.ServiceOrderWhereInput = { status: 'IN_PROGRESS', dueDate: null, scheduledFor: null }
    const p0: Prisma.ServiceOrderWhereInput = { OR: [overdue, withoutCharge, chargeOverdue] }
    const p1: Prisma.ServiceOrderWhereInput = { OR: [withoutOwner, stalled, {status:'DONE', billingTreatment:'RETURN_PENDING'}] }
    const additional: Prisma.ServiceOrderWhereInput[] = []
    const operational: Record<string, Prisma.ServiceOrderWhereInput> = { open: { status: { in: ['OPEN', 'ASSIGNED'] } }, in_progress: { status: 'IN_PROGRESS' }, overdue, done: { status: 'DONE' }, without_charge: withoutCharge }
    const priorities: Record<string, Prisma.ServiceOrderWhereInput> = { P0: p0, P1: { AND: [{ NOT: p0 }, p1] }, P2: { AND: [active, { NOT: p0 }, { NOT: p1 }] }, P3: { AND: [{ NOT: active }, { NOT: p0 }, {NOT: p1}] } }
    if (filters.operationalFilter && filters.operationalFilter !== 'all') {
      if (!operational[filters.operationalFilter]) throw new BadRequestException('Filtro operacional inválido')
      additional.push(operational[filters.operationalFilter])
    }
    if (filters.priorityFilter && filters.priorityFilter !== 'all') {
      if (!priorities[filters.priorityFilter]) throw new BadRequestException('Prioridade operacional inválida')
      additional.push(priorities[filters.priorityFilter])
    }
    if (filters.deadlineFilter === 'overdue') additional.push(overdue)
    else if (filters.deadlineFilter === 'no_deadline') additional.push({ dueDate: null, scheduledFor: null })
    if (filters.unassigned === 'true') additional.push({ assignedToPersonId: null })
    const from = parseOptionalDate('from', filters.from)
    const to = parseOptionalDate('to', filters.to)
    if (from && to && from.getTime() > to.getTime()) throw new BadRequestException('intervalo inválido: from não pode ser maior que to')
    const where: Prisma.ServiceOrderWhereInput = { orgId, ...(additional.length ? { AND: additional } : {}) }
    if (filters.id) where.id = filters.id
    if (filters.appointmentId) where.appointmentId = filters.appointmentId
    if (filters.customerId) where.customerId = filters.customerId
    if (filters.assignedToPersonId) where.assignedToPersonId = filters.assignedToPersonId
    if (filters.status != null) { if (!isStatus(filters.status)) throw new BadRequestException('status inválido'); where.status = filters.status }
    if (from || to) { where.scheduledFor = {}; if (from) where.scheduledFor.gte = from; if (to) where.scheduledFor.lte = to }
    if (filters.search) {
      const s = String(filters.search)
      where.OR = [{ title: { contains: s, mode: 'insensitive' } }, { description: { contains: s, mode: 'insensitive' } }, { customer: { OR: [{ name: { contains: s, mode: 'insensitive' } }, { email: { contains: s, mode: 'insensitive' } }, { phone: { contains: s, mode: 'insensitive' } }] } }]
    }
    const [rows, total] = await Promise.all([
      this.prisma.serviceOrder.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit, include: { customer: { select: { id: true, name: true, phone: true } }, assignedTo: { select: { id: true, name: true } }, appointment: { select: { id: true, startsAt: true, endsAt: true, status: true } } } }),
      this.prisma.serviceOrder.count({ where }),
    ])
    return { data: await this.attachFinancialSummary(orgId, rows), pagination: { page, limit, total, pages: Math.ceil(total / limit) } }
  }

  async get(orgId: string, id: string) {
    if (!orgId) throw new BadRequestException('orgId é obrigatório')
    if (!id) throw new BadRequestException('id é obrigatório')
    const order = await this.prisma.serviceOrder.findFirst({ where: { id, orgId }, include: { customer: { select: { id: true, name: true, phone: true } }, assignedTo: { select: { id: true, name: true } }, appointment: { select: { id: true, startsAt: true, endsAt: true, status: true } } } })
    if (!order) throw new NotFoundException('Ordem de serviço não encontrada')
    const [enriched] = await this.attachFinancialSummary(orgId, [order])
    if (!enriched) throw new NotFoundException('Ordem de serviço não encontrada')
    return enriched
  }
}
