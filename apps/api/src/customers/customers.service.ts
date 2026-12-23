import { receiptsAuthority } from '../common/finance/receipts-authority'
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { csvRow } from '../common/csv'
import { PrismaService } from '../prisma/prisma.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { NotificationsService } from '../notifications/notifications.service'
import { OnboardingService } from '../onboarding/onboarding.service'
import { AUDIT_ACTIONS } from '../audit/audit.actions'
import { AnalyticsService, UsageMetricEvent } from '../analytics/analytics.service'
import { Prisma } from '@prisma/client'
import { IdempotencyService } from '../common/idempotency/idempotency.service'
import { notificationRoutes } from '@nexogestao/common'
import { ListCustomersQueryDto } from './dto/list-customers-query.dto'

import { comparableName, isPlausiblePhone, isValidCpfCnpj } from '../common/br-documents'
import { canReadCustomerDocument } from './customer-document'

function normalizeEmail(v?: string): string | null {
  const s = (v ?? '').trim().toLowerCase()
  return s ? s : null
}

function normalizePhone(v?: string): string {
  const digits = (v ?? '').replace(/\D/g, '').trim()
  return digits
}

function normalizeCpfCnpj(v?: string): string | null {
  const digits = (v ?? '').replace(/\D/g, '').trim()
  if (!digits) return null
  // F2 · Lote 10: confere os dígitos verificadores (antes só o tamanho).
  if ((digits.length !== 11 && digits.length !== 14) || !isValidCpfCnpj(digits)) {
    throw new BadRequestException({ code: 'CUSTOMER_DOCUMENT_INVALID', message: 'CPF/CNPJ inválido: confira os dígitos.' })
  }
  return digits
}

function assertPlausiblePhone(phone: string) {
  // F2 · Lote 10: telefone com DDD (o WhatsApp não entrega para números curtos).
  if (!isPlausiblePhone(phone)) {
    throw new BadRequestException({ code: 'CUSTOMER_PHONE_INVALID', message: 'Telefone inválido: informe DDD e número (10 a 15 dígitos).' })
  }
}

function normalizeAddress(v?: string): string | null {
  const normalized = (v ?? '').trim()
  return normalized || null
}

function isUniqueConflict(err: any): boolean {
  return err?.code === 'P2002'
}

function parseExpectedUpdatedAt(value?: string): Date {
  if (!value) {
    throw new BadRequestException({
      code: 'EXPECTED_UPDATED_AT_REQUIRED',
      message: 'expectedUpdatedAt é obrigatório para atualizar cliente protegido.',
    })
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException('expectedUpdatedAt inválido (use ISO)')
  }
  return parsed
}

@Injectable()
export class CustomersService {
  private readonly logger = new Logger(CustomersService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly onboardingService: OnboardingService,
    private readonly analytics: AnalyticsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  private buildCreateCustomerIdempotencyKey(input: {
    orgId: string
    name: string
    phone: string
    email?: string | null
  }): string {
    return [
      'customer-create',
      input.orgId,
      input.name.trim().toLowerCase(),
      input.phone,
      (input.email ?? '').trim().toLowerCase() || '-',
    ].join(':')
  }

  async list(orgId: string, query?: ListCustomersQueryDto, customerIds?: string[]) {
    if (!orgId) throw new BadRequestException('orgId é obrigatório')

    let page = Number(query?.page) || 1
    const limit = Number(query?.limit) || 20

    const where: Prisma.CustomerWhereInput = { orgId, ...(customerIds ? { id: { in: customerIds } } : {}), ...(query?.active ? { active: query.active === 'active' } : {}) }

    if (query?.search) {
      const s = String(query.search)
      where.OR = [
        { name: { contains: s, mode: 'insensitive' } },
        { email: { contains: s, mode: 'insensitive' } },
        { phone: { contains: s, mode: 'insensitive' } },
      ]
    }

    if (query?.focusId) {
      const focused = await this.prisma.customer.findFirst({ where: { AND: [where, { id: query.focusId }] }, select: { id: true, createdAt: true } })
      if (focused) {
        const before = await this.prisma.customer.count({ where: { AND: [where, { OR: [{ createdAt: { gt: focused.createdAt } }, { createdAt: focused.createdAt, id: { gt: focused.id } }] }] } })
        page = Math.floor(before / limit) + 1
      }
    }
    const skip = (page - 1) * limit

    const [items, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip,
      }),
      this.prisma.customer.count({ where }),
    ])

    return {
      data: items,
      meta: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    }
  }

  async exportCsv(orgId: string, customerId?: string, actorUserId?: string, actorPersonId?: string) {
    if (customerId && !await this.prisma.customer.findFirst({ where: { id: customerId, orgId }, select: { id: true } })) throw new NotFoundException('Cliente não encontrado')
    const customers = await this.prisma.customer.findMany({
      where: { orgId, ...(customerId ? { id: customerId } : {}) },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, email: true, phone: true, active: true, createdAt: true },
    })

    const header = 'ID,Nome,Email,Telefone,Ativo,Criado Em\n'
    const rows = customers
      .map((c) => {
        return csvRow([c.id, c.name, c.email || '', c.phone, c.active ? 'Sim' : 'Não', c.createdAt.toISOString()])
      })
      .join('\n')

    if (actorUserId) await this.audit.log({
      orgId, actorUserId, actorPersonId, personId: actorPersonId, action: AUDIT_ACTIONS.CUSTOMERS_EXPORTED,
      entityType: customerId ? 'CUSTOMER' : 'ORGANIZATION', entityId: customerId ?? orgId,
      context: 'Exportação de cadastro de clientes gerada',
      metadata: { scope: customerId ? 'customer' : 'organization', format: 'csv', recordCount: customers.length },
    })
    return header + rows
  }

  async get(orgId: string, id: string) {
    if (!orgId) throw new BadRequestException('orgId é obrigatório')

    const customer = await this.prisma.customer.findFirst({
      where: { id, orgId },
    })

    if (!customer) throw new NotFoundException('Cliente não encontrado')
    return customer
  }

  /** F2 · Lote 10: CPF/CNPJ não se repete entre clientes da mesma empresa (verificação na aplicação; dados
   * antigos duplicados aparecem em `duplicates` para revisão, sem bloqueio retroativo). */
  private async assertDocumentAvailable(orgId: string, cpfCnpj: string | null, exceptId?: string) {
    if (!cpfCnpj) return
    const dup = await this.prisma.customer.findFirst({ where: { orgId, cpfCnpj, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } })
    if (dup) throw new BadRequestException({ code: 'CUSTOMER_DOCUMENT_DUPLICATE', message: 'Já existe um cliente com este CPF/CNPJ.', details: { customerId: dup.id } })
  }

  /**
   * F2 · Lote 10 (complemento): o telefone pode ser compartilhado (família, sócios, empresa e responsável), mas
   * só com confirmação explícita. Sem ela, a API devolve quem já usa o número para a tela perguntar.
   */
  private async assertPhoneSharingConfirmed(orgId: string, phone: string, allowShared: boolean | undefined, exceptId?: string) {
    if (allowShared) return
    const holders = await this.prisma.customer.findMany({
      where: { orgId, phone, mergedIntoId: null, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { id: true, name: true, active: true },
      orderBy: { createdAt: 'asc' },
      take: 3,
    })
    if (!holders.length) return
    const names = holders.map(h => h.name).join(', ')
    throw new BadRequestException({
      code: 'CUSTOMER_PHONE_SHARED',
      message: `Este telefone já está no cadastro de ${names}. Confirme para usar o mesmo número.`,
      details: { customers: holders },
    })
  }

  /**
   * F2 · Lote 10 — possíveis duplicados para revisão: mesmo CPF/CNPJ (cadastros antigos) ou mesmo nome sem acentos.
   * Somente leitura; a unificação continua manual (editar e desativar), sem apagar histórico.
   */
  async duplicates(orgId: string) {
    const rows = await this.prisma.customer.findMany({
      where: { orgId, mergedIntoId: null },
      select: { id: true, name: true, phone: true, email: true, cpfCnpj: true, active: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: 5000,
    })
    const groups = new Map<string, { reason: 'DOCUMENT' | 'NAME'; key: string; customers: typeof rows }>()
    for (const row of rows) {
      const keys: Array<['DOCUMENT' | 'NAME', string]> = [['NAME', comparableName(row.name)]]
      if (row.cpfCnpj) keys.unshift(['DOCUMENT', row.cpfCnpj])
      for (const [reason, key] of keys) {
        if (!key) continue
        const id = `${reason}:${key}`
        const group = groups.get(id) ?? { reason, key, customers: [] }
        group.customers.push(row)
        groups.set(id, group)
      }
    }
    const result = [...groups.values()]
      .filter(group => group.customers.length > 1)
      .map(group => ({
        reason: group.reason,
        customers: group.customers.map(c => ({ id: c.id, name: c.name, active: c.active, createdAt: c.createdAt, phoneEnding: c.phone ? c.phone.slice(-4) : null, hasEmail: Boolean(c.email) })),
      }))
      .sort((a, b) => (a.reason === b.reason ? b.customers.length - a.customers.length : a.reason === 'DOCUMENT' ? -1 : 1))
    return { scanned: rows.length, truncated: rows.length === 5000, groups: result.slice(0, 100) }
  }

  async workspace(orgId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, orgId },
    })

    if (!customer) throw new NotFoundException('Cliente não encontrado')

    const now = new Date()
    const [
      appointments,
      serviceOrders,
      charges,
      timeline,
      spending,
      salesOrders,
    ] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { orgId, customerId: id },
        orderBy: { startsAt: 'desc' },
        take: 50,
      }),
      this.prisma.serviceOrder.findMany({
        where: { orgId, customerId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.charge.findMany({
        where: { orgId, customerId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.timelineEvent.findMany({
        where: {
          orgId,
          OR: [
            { customerId: id },
            { metadata: { path: ['customerId'], equals: id } },
            { metadata: { path: ['entityId'], equals: id } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      // §30 (R5/R2): what the customer paid, from the organization's financial authority, in its currency only.
      receiptsAuthority(this.prisma, orgId, { customerId: id }),
      // F2 · Lote 10: vendas do cliente no relacionamento (antes ausentes do histórico consolidado).
      this.prisma.salesOrder.findMany({
        where: { orgId, customerId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: { id: true, status: true, currency: true, totalCents: true, createdAt: true, charges: { where: { orgId, status: { not: 'CANCELED' } }, select: { id: true, status: true }, take: 1 } },
      }),
    ])
    // F2 · Lote 10: o que pede ação com este cliente, a partir dos mesmos registros (sem consulta nova).
    const pending = {
      overdueCharges: charges.filter(c => c.status === 'OVERDUE' || (c.status === 'PENDING' && c.dueDate < now)).length,
      overdueAmountCents: charges.filter(c => c.status === 'OVERDUE' || (c.status === 'PENDING' && c.dueDate < now)).reduce((sum, c) => sum + c.amountCents, 0),
      openServiceOrders: serviceOrders.filter(o => o.status === 'OPEN' || o.status === 'ASSIGNED' || o.status === 'IN_PROGRESS').length,
      serviceOrdersWithoutResponsible: serviceOrders.filter(o => (o.status === 'OPEN' || o.status === 'ASSIGNED') && !o.assignedToPersonId).length,
      nextAppointmentAt: appointments.filter(a => (a.status === 'SCHEDULED' || a.status === 'CONFIRMED') && a.startsAt > now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0]?.startsAt ?? null,
      salesAwaitingFulfillment: salesOrders.filter(o => o.status === 'OPEN').length,
      salesWithoutCharge: salesOrders.filter(o => o.status === 'FULFILLED' && !o.charges.length).length,
    }

    return {
      customer,
      timeline,
      appointments,
      serviceOrders,
      charges,
      salesOrders: salesOrders.map(({ charges: linked, ...order }) => ({ ...order, chargeStatus: linked[0]?.status ?? null })),
      pending,
      // §29: charges paid net of refunds plus POS purchases net of confirmed refunds. §30: from the financial authority.
      totalSpentCents: spending.netCents,
      spending: {
        source: spending.source,
        currency: spending.currency,
        reconciled: spending.reconciled,
        otherCurrencies: spending.otherCurrencies,
      },
    }
  }

  async create(params: {
    orgId: string
    createdBy: string | null
    personId: string | null
    name: string
    phone: string
    email?: string
    notes?: string
    cpfCnpj?: string
    address?: string
    idempotencyKey?: string | null
    allowSharedPhone?: boolean
  }) {
    const name = params.name?.trim()
    const phone = normalizePhone(params.phone)
    const email = normalizeEmail(params.email)
    const notes = (params.notes ?? '').trim() || null
    const cpfCnpj = normalizeCpfCnpj(params.cpfCnpj)
    const address = normalizeAddress(params.address)

    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')
    if (!name) throw new BadRequestException('Nome é obrigatório')
    if (!phone) {
      throw new BadRequestException('Telefone (WhatsApp) é obrigatório')
    }
    assertPlausiblePhone(phone)
    await this.assertDocumentAvailable(params.orgId, cpfCnpj)

    const byEmail = email
      ? await this.prisma.customer.findFirst({
          where: { email, orgId: params.orgId },
          select: { id: true },
        })
      : null
    if (byEmail) {
      throw new BadRequestException('Já existe um cliente com este e-mail')
    }

    await this.assertPhoneSharingConfirmed(params.orgId, phone, params.allowSharedPhone)

    const idempotencyKey =
      params.idempotencyKey?.trim() ||
      this.buildCreateCustomerIdempotencyKey({
        orgId: params.orgId,
        name,
        phone,
        email,
      })

    const idem = await this.idempotency.begin({
      orgId: params.orgId,
      scope: 'customers.create',
      idempotencyKey,
      payload: { name, phone, email, notes, cpfCnpj, address },
    })
    if (idem.mode === 'replay') {
      return idem.response as any
    }

    let created: any
    try {
      try {
        created = await this.prisma.customer.create({
          data: {
            orgId: params.orgId,
            name,
            phone,
            email,
            notes,
            cpfCnpj,
            address,
            active: true,
          },
        })
      } catch (err) {
        if (!isUniqueConflict(err)) throw err
        throw new BadRequestException(
          'Cliente já existe com o mesmo e-mail ou CPF/CNPJ nesta organização',
        )
      }

    const context = `Cliente criado: ${created.name}`

    await this.timeline.log({
      orgId: params.orgId,
      action: 'CUSTOMER_CREATED',
      description: context,
      personId: params.personId,
      customerId: created.id,
      metadata: {
        customerId: created.id,
        customerName: created.name,
      },
    })

    await this.audit.log({
      orgId: params.orgId,
      action: AUDIT_ACTIONS.CUSTOMER_CREATED,
      actorUserId: params.createdBy,
      actorPersonId: params.personId,
      personId: params.personId,
      entityType: 'CUSTOMER',
      entityId: created.id,
      context,
      metadata: {
        customerId: created.id,
        name: created.name,
        phone: created.phone,
        email: created.email,
        active: created.active,
      },
    })

    try {
      await this.notificationsService.createNotification({
        orgId: created.orgId,
        eventKey: `customer.created:${created.id}`,
        type: 'CUSTOMER_CREATED',
        title: 'Novo cliente',
        message: `Novo cliente ${created.name} criado.`,
        severity: 'INFO',
        source: 'customers',
        audience: { kind: 'user', userId: params.createdBy },
        entityType: 'CUSTOMER',
        entityId: created.id,
        routeHint: notificationRoutes.customer(created.id),
        metadata: { customerId: created.id },
        occurredAt: created.createdAt,
      })
    } catch (error) {
      this.logger.error({
        event: 'notification_producer_failed',
        producer: 'customer.created',
        orgId: created.orgId,
        entityId: created.id,
        errorType: error instanceof Error ? error.name : 'UnknownError',
      })
    }

    await this.onboardingService.completeOnboardingStep(
      params.orgId,
      'createCustomer',
    )

    void this.analytics.track({
      orgId: params.orgId,
      userId: params.createdBy ?? undefined,
      event:
        (UsageMetricEvent as any)?.CUSTOMER_CREATED ??
        (UsageMetricEvent as any)?.LOGIN,
      metadata: {
        source: 'customer_create',
        customerId: created.id,
      },
    })

      await this.idempotency.complete(idem.recordId, created)
      return created
    } catch (error: any) {
      await this.idempotency.fail(idem.recordId, error?.code)
      throw error
    }
  }

  async update(params: {
    orgId: string
    updatedBy: string | null
    personId: string | null
    id: string
    data: {
      name?: string
      phone?: string
      email?: string | null
      notes?: string | null
      cpfCnpj?: string | null
      address?: string | null
      active?: boolean
      expectedUpdatedAt?: string
      allowSharedPhone?: boolean
    }
    actorRole?: string | null
  }) {
    if (!params.orgId) throw new BadRequestException('orgId é obrigatório')
    if (!params.id) throw new BadRequestException('id é obrigatório')

    const before = await this.prisma.customer.findFirst({
      where: { id: params.id, orgId: params.orgId },
      select: {
        id: true,
        name: true,
        phone: true,
        email: true,
        notes: true,
        active: true,
        cpfCnpj: true,
        mergedIntoId: true,
        updatedAt: true,
      },
    })

    if (!before) throw new NotFoundException('Cliente não encontrado')
    if (before.mergedIntoId) {
      throw new BadRequestException({
        code: 'CUSTOMER_MERGED',
        message: 'Este cadastro foi unificado em outro cliente. Edite o cliente principal.',
        details: { mergedIntoId: before.mergedIntoId },
      })
    }

    const data: Record<string, unknown> = {}

    if (typeof params.data.name === 'string') {
      const v = params.data.name.trim()
      if (!v) throw new BadRequestException('Nome inválido')
      data.name = v
    }

    if (typeof params.data.phone === 'string') {
      const v = normalizePhone(params.data.phone)
      if (!v) throw new BadRequestException('Telefone inválido')
      if (v !== before.phone) {
        assertPlausiblePhone(v)
        await this.assertPhoneSharingConfirmed(params.orgId, v, params.data.allowSharedPhone, params.id)
      }
      data.phone = v
    }

    if (params.data.email === null) {
      data.email = null
    } else if (typeof params.data.email === 'string') {
      const v = normalizeEmail(params.data.email)

      if (v && v !== before.email) {
        const dup = await this.prisma.customer.findFirst({
          where: {
            email: v,
            orgId: params.orgId,
            NOT: { id: params.id },
          },
          select: { id: true },
        })

        if (dup) {
          throw new BadRequestException('Já existe um cliente com este e-mail')
        }
      }

      data.email = v
    }

    if (params.data.notes === null) {
      data.notes = null
    } else if (typeof params.data.notes === 'string') {
      const v = params.data.notes.trim()
      data.notes = v ? v : null
    }

    if (params.data.cpfCnpj !== undefined) {
      const rawDigits = (params.data.cpfCnpj ?? '').replace(/\D/g, '') || null
      // Cadastros antigos: reenviar o mesmo documento não é troca, mesmo que ele não passe na conferência atual.
      if (rawDigits !== (before.cpfCnpj ?? null)) {
        if (params.actorRole !== undefined && !canReadCustomerDocument(params.actorRole) && before.cpfCnpj) {
          throw new ForbiddenException({ code: 'CUSTOMER_DOCUMENT_FORBIDDEN', message: 'Só administradores e gestores podem trocar ou apagar o CPF/CNPJ.' })
        }
        data.cpfCnpj = normalizeCpfCnpj(params.data.cpfCnpj ?? undefined)
        await this.assertDocumentAvailable(params.orgId, data.cpfCnpj as string | null, params.id)
      }
    }
    if (params.data.address !== undefined) {
      data.address = normalizeAddress(params.data.address ?? undefined)
    }

    if (typeof params.data.active === 'boolean') {
      data.active = params.data.active
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Nenhum campo para atualizar')
    }

    const expectedUpdatedAt = parseExpectedUpdatedAt(
      (params.data as any).expectedUpdatedAt,
    )

    const result = await this.prisma.customer.updateMany({
      where: { id: params.id, orgId: params.orgId, updatedAt: expectedUpdatedAt },
      data,
    })

    if (result.count === 0) {
      const latest = await this.prisma.customer.findFirst({
        where: { id: params.id, orgId: params.orgId },
        select: { id: true, updatedAt: true, active: true },
      })
      if (!latest) throw new NotFoundException('Cliente não encontrado')
      throw new ConflictException({
        code: 'CUSTOMER_CONCURRENT_MODIFICATION',
        message:
          'Cliente foi alterado por outra operação. Recarregue antes de salvar.',
        details: {
          customerId: latest.id,
          currentUpdatedAt: latest.updatedAt,
          active: latest.active,
        },
      })
    }

    const updated = await this.prisma.customer.findFirst({
      where: { id: params.id, orgId: params.orgId },
    })

    if (!updated) throw new NotFoundException('Cliente não encontrado')

    const context = `Cliente atualizado: ${updated.name}`

    await this.timeline.log({
      orgId: params.orgId,
      action: 'CUSTOMER_UPDATED',
      description: context,
      personId: params.personId,
      customerId: updated.id,
      metadata: {
        customerId: updated.id,
        customerName: updated.name,
        changedFields: Object.keys(data),
      },
    })

    const activeChanged =
      data.active !== undefined && data.active !== before.active

    await this.audit.log({
      orgId: params.orgId,
      action: activeChanged
        ? AUDIT_ACTIONS.CUSTOMER_ACTIVE_CHANGED
        : AUDIT_ACTIONS.CUSTOMER_UPDATED,
      actorUserId: params.updatedBy,
      actorPersonId: params.personId,
      personId: params.personId,
      entityType: 'CUSTOMER',
      entityId: updated.id,
      context,
      metadata: {
        customerId: updated.id,
        before: { id: before.id, name: before.name, phone: before.phone, email: before.email, notes: before.notes, active: before.active, updatedAt: before.updatedAt },
        after: {
          id: updated.id,
          name: updated.name,
          phone: updated.phone,
          email: updated.email,
          notes: updated.notes,
          active: updated.active,
        },
        // Documents and addresses are personal data: audit the field changes, not their values.
        patch: Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'cpfCnpj' && key !== 'address')),
        changedFields: Object.keys(data),
      },
    })

    return updated
  }
}
