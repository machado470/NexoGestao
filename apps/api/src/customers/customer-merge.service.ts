import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { TimelineService } from '../timeline/timeline.service'
import { AuditService } from '../audit/audit.service'
import { AUDIT_ACTIONS } from '../audit/audit.actions'

/**
 * F2 · Lote 10 (complemento) — unificação de clientes duplicados.
 *
 * O cliente principal (`targetId`) recebe todos os vínculos do duplicado (`sourceId`): O.S., agenda,
 * cobranças, vendas, orçamentos, faturas, rascunhos fiscais, conversas, mensagens e linha do tempo.
 * Nada é apagado: o duplicado fica inativo, aponta para o principal (`mergedIntoId`) e não pode ser
 * reativado (restrição no banco). Campos vazios do principal são completados com os do duplicado.
 *
 * Ordem das trocas: orçamentos antes das O.S. e das cobranças, porque os gatilhos de conversão de
 * orçamento exigem que O.S. e cobrança tenham o mesmo cliente do orçamento.
 */
const RELATIONS = [
  'serviceQuotes',
  'serviceOrders',
  'charges',
  'appointments',
  'salesOrders',
  'invoices',
  'fiscalDrafts',
  'whatsAppConversations',
  'whatsAppMessages',
  'timelineEvents',
] as const
type Relation = (typeof RELATIONS)[number]
export type MergeCounts = Record<Relation, number>

type MergeCustomer = {
  id: string
  name: string
  phone: string
  email: string | null
  cpfCnpj: string | null
  address: string | null
  notes: string | null
  active: boolean
  mergedIntoId: string | null
  updatedAt: Date
}

const CUSTOMER_SELECT = {
  id: true,
  name: true,
  phone: true,
  email: true,
  cpfCnpj: true,
  address: true,
  notes: true,
  active: true,
  mergedIntoId: true,
  updatedAt: true,
} as const

type Db = Prisma.TransactionClient | PrismaService

function relationDelegates(db: Db): Record<Relation, { count(args: any): Promise<number>; updateMany(args: any): Promise<{ count: number }> }> {
  const anyDb = db as any
  return {
    serviceQuotes: anyDb.serviceQuote,
    serviceOrders: anyDb.serviceOrder,
    charges: anyDb.charge,
    appointments: anyDb.appointment,
    salesOrders: anyDb.salesOrder,
    invoices: anyDb.invoice,
    fiscalDrafts: anyDb.fiscalDraft,
    whatsAppConversations: anyDb.whatsAppConversation,
    whatsAppMessages: anyDb.whatsAppMessage,
    timelineEvents: anyDb.timelineEvent,
  }
}

function blockersFor(target: MergeCustomer, source: MergeCustomer): string[] {
  const blockers: string[] = []
  if (target.id === source.id) blockers.push('SAME_CUSTOMER')
  if (target.mergedIntoId) blockers.push('TARGET_ALREADY_MERGED')
  if (source.mergedIntoId && source.mergedIntoId !== target.id) blockers.push('SOURCE_ALREADY_MERGED')
  // Documentos diferentes indicam pessoas diferentes: não unificar.
  if (target.cpfCnpj && source.cpfCnpj && target.cpfCnpj !== source.cpfCnpj) blockers.push('DOCUMENT_MISMATCH')
  return blockers
}

const BLOCKER_MESSAGES: Record<string, string> = {
  SAME_CUSTOMER: 'Escolha dois clientes diferentes.',
  TARGET_ALREADY_MERGED: 'O cliente principal já foi unificado em outro cadastro.',
  SOURCE_ALREADY_MERGED: 'Este cadastro já foi unificado em outro cliente.',
  DOCUMENT_MISMATCH: 'Os dois cadastros têm CPF/CNPJ diferentes: provavelmente são pessoas diferentes.',
}

/** Campos do principal que ficam vazios e serão completados com os do duplicado (só nomes, sem valores). */
function fieldsToFill(target: MergeCustomer, source: MergeCustomer) {
  const fields: Array<'email' | 'cpfCnpj' | 'address'> = []
  if (!target.email && source.email) fields.push('email')
  if (!target.cpfCnpj && source.cpfCnpj) fields.push('cpfCnpj')
  if (!target.address && source.address) fields.push('address')
  return fields
}

function brDate(date: Date) {
  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
}

@Injectable()
export class CustomerMergeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timeline: TimelineService,
    private readonly audit: AuditService,
  ) {}

  private async load(db: Db, orgId: string, targetId: string, sourceId: string) {
    const rows: MergeCustomer[] = await (db as any).customer.findMany({
      where: { orgId, id: { in: [targetId, sourceId] } },
      select: CUSTOMER_SELECT,
    })
    const target = rows.find(r => r.id === targetId)
    const source = rows.find(r => r.id === sourceId)
    if (!target || !source) throw new NotFoundException('Cliente não encontrado')
    return { target, source }
  }

  private async counts(db: Db, orgId: string, customerId: string): Promise<MergeCounts> {
    const delegates = relationDelegates(db)
    const values = await Promise.all(RELATIONS.map(r => delegates[r].count({ where: { orgId, customerId } })))
    return Object.fromEntries(RELATIONS.map((r, i) => [r, values[i]])) as MergeCounts
  }

  private summary(c: MergeCustomer) {
    return { id: c.id, name: c.name, active: c.active, phoneEnding: c.phone ? c.phone.slice(-4) : null, hasEmail: Boolean(c.email), hasDocument: Boolean(c.cpfCnpj), updatedAt: c.updatedAt }
  }

  async preview(orgId: string, targetId: string, sourceId: string) {
    if (targetId === sourceId) throw new BadRequestException({ code: 'CUSTOMER_MERGE_BLOCKED', message: BLOCKER_MESSAGES.SAME_CUSTOMER, details: { blockers: ['SAME_CUSTOMER'] } })
    const { target, source } = await this.load(this.prisma, orgId, targetId, sourceId)
    const blockers = blockersFor(target, source)
    return {
      target: this.summary(target),
      source: this.summary(source),
      alreadyMerged: source.mergedIntoId === target.id,
      moves: await this.counts(this.prisma, orgId, source.id),
      fill: fieldsToFill(target, source),
      discards: [
        ...(target.email && source.email && target.email !== source.email ? ['email'] : []),
        ...(target.address && source.address && target.address !== source.address ? ['address'] : []),
      ],
      keepsSourcePhone: source.phone !== target.phone,
      blockers: blockers.map(code => ({ code, message: BLOCKER_MESSAGES[code] })),
    }
  }

  async merge(params: {
    orgId: string
    targetId: string
    sourceId: string
    expectedTargetUpdatedAt: string
    expectedSourceUpdatedAt: string
    actorUserId: string | null
    actorPersonId: string | null
  }) {
    const { orgId, targetId, sourceId } = params
    if (targetId === sourceId) throw new BadRequestException({ code: 'CUSTOMER_MERGE_BLOCKED', message: BLOCKER_MESSAGES.SAME_CUSTOMER, details: { blockers: ['SAME_CUSTOMER'] } })

    const result = await this.prisma.$transaction(async tx => {
      // Trava os dois cadastros sempre na mesma ordem (evita impasse entre unificações cruzadas).
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE "orgId" = ${orgId} AND id IN (${targetId}, ${sourceId}) ORDER BY id FOR UPDATE`
      const { target, source } = await this.load(tx, orgId, targetId, sourceId)

      // Repetição da mesma unificação: devolve o resultado sem mexer em nada.
      if (source.mergedIntoId === target.id) {
        return { replay: true as const, target, source, moved: null as MergeCounts | null, filled: [] as string[] }
      }
      const blockers = blockersFor(target, source)
      if (blockers.length) {
        throw new BadRequestException({ code: 'CUSTOMER_MERGE_BLOCKED', message: BLOCKER_MESSAGES[blockers[0]], details: { blockers } })
      }
      if (
        target.updatedAt.toISOString() !== new Date(params.expectedTargetUpdatedAt).toISOString() ||
        source.updatedAt.toISOString() !== new Date(params.expectedSourceUpdatedAt).toISOString()
      ) {
        throw new ConflictException({ code: 'CUSTOMER_CONCURRENT_MODIFICATION', message: 'Um dos cadastros foi alterado. Revise a prévia antes de unificar.' })
      }

      const delegates = relationDelegates(tx)
      const moved = {} as MergeCounts
      for (const relation of RELATIONS) {
        moved[relation] = (await delegates[relation].updateMany({ where: { orgId, customerId: source.id }, data: { customerId: target.id } })).count
      }
      // Cadastros que já tinham sido unificados no duplicado passam a apontar para o principal.
      const reparented = (await tx.customer.updateMany({ where: { orgId, mergedIntoId: source.id }, data: { mergedIntoId: target.id } })).count

      const filled = fieldsToFill(target, source)
      const now = new Date()
      const extraContact = [
        source.phone !== target.phone ? `tel. ${source.phone}` : null,
        source.email && target.email && source.email !== target.email ? `e-mail ${source.email}` : null,
      ].filter(Boolean)
      const targetNote = `[Unificação ${brDate(now)}] Cadastro "${source.name}" incorporado${extraContact.length ? ` (${extraContact.join(', ')})` : ''}.`
      const sourceNote = `[Unificação ${brDate(now)}] Unificado em "${target.name}".`

      // O duplicado libera e-mail e documento antes de o principal recebê-los (ambos são únicos na empresa).
      await tx.customer.update({
        where: { id: source.id },
        data: {
          active: false,
          mergedIntoId: target.id,
          mergedAt: now,
          ...(filled.includes('email') ? { email: null } : {}),
          ...(filled.includes('cpfCnpj') ? { cpfCnpj: null } : {}),
          notes: [source.notes, sourceNote].filter(Boolean).join('\n'),
        },
      })
      await tx.customer.update({
        where: { id: target.id },
        data: {
          ...(filled.includes('email') ? { email: source.email } : {}),
          ...(filled.includes('cpfCnpj') ? { cpfCnpj: source.cpfCnpj } : {}),
          ...(filled.includes('address') ? { address: source.address } : {}),
          notes: [target.notes, targetNote].filter(Boolean).join('\n'),
        },
      })

      await this.timeline.logInTransaction(
        {
          orgId,
          action: 'CUSTOMER_MERGED',
          description: `Cadastro "${source.name}" unificado em "${target.name}"`,
          personId: params.actorPersonId,
          customerId: target.id,
          metadata: { customerId: target.id, sourceCustomerId: source.id, sourceCustomerName: source.name, moved, reparented, filledFields: filled, actorUserId: params.actorUserId },
        },
        tx as any,
      )
      return { replay: false as const, target, source, moved, filled }
    }, { timeout: 20000 })

    if (!result.replay) {
      await this.audit.log({
        orgId,
        action: AUDIT_ACTIONS.CUSTOMER_MERGED,
        actorUserId: params.actorUserId,
        actorPersonId: params.actorPersonId,
        personId: params.actorPersonId,
        entityType: 'CUSTOMER',
        entityId: targetId,
        context: `Cliente unificado: ${result.source.name} → ${result.target.name}`,
        // Sem documento, e-mail ou telefone: só identificadores e contagens.
        metadata: { targetCustomerId: targetId, sourceCustomerId: sourceId, moved: result.moved, filledFields: result.filled },
      })
    }

    const target = await this.prisma.customer.findFirst({ where: { id: targetId, orgId } })
    return { merged: true, replay: result.replay, targetCustomerId: targetId, sourceCustomerId: sourceId, moved: result.moved, filled: result.filled, target }
  }
}
