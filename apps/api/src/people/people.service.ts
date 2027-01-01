import { Injectable, BadRequestException, ConflictException, NotFoundException, ForbiddenException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { isEmail } from 'class-validator'
import { PrismaService } from '../prisma/prisma.service'
import { AuditService } from '../audit/audit.service'
import { TimelineService } from '../timeline/timeline.service'
import type { ActorSession } from '../auth/actor-session'
import { assertActiveAdmin, assertIdentityVerified, lockOrganization } from '../auth/identity-gate'
import { markSessionsRevoked } from '../auth/session-revocation-records'
import { assertSeatAvailable } from '../quotas/seat-limit'
import { normalizeWeeklyWorkSchedule } from './person-weekly-work-schedule'

/** Códigos de papel de acesso: a função na equipe é texto livre e não pode parecer uma permissão. */
const ACCESS_ROLE_CODES = new Set(['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR'])
const PROFILE_FIELDS = ['name', 'role', 'email'] as const

type ActivityEvent = { input: Parameters<TimelineService['logInTransaction']>[0]; id: string }

@Injectable()
export class PeopleService {
  private static readonly MAX_DAILY_CAPACITY = 100
  private static readonly MAX_WORKLOAD_NOTES_LENGTH = 500

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly timeline: TimelineService,
  ) {}

  private parseExpectedUpdatedAt(value?: string): Date {
    if (!value) {
      throw new BadRequestException({
        code: 'EXPECTED_UPDATED_AT_REQUIRED',
        message: 'expectedUpdatedAt é obrigatório para atualizar pessoa.',
      })
    }
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException('expectedUpdatedAt inválido (use ISO)')
    }
    return parsed
  }

  private validateCapacityPatch(data: any) {
    for (const field of ['dailyServiceOrderCapacity', 'dailyAppointmentCapacity'] as const) {
      const value = data?.[field]
      if (value === undefined) continue
      if (!Number.isInteger(value) || value <= 0 || value > PeopleService.MAX_DAILY_CAPACITY) {
        throw new BadRequestException(`${field} deve ser um inteiro entre 1 e ${PeopleService.MAX_DAILY_CAPACITY}.`)
      }
    }
    if (data?.workloadNotes !== undefined && data.workloadNotes !== null) {
      if (typeof data.workloadNotes !== 'string' || data.workloadNotes.length > PeopleService.MAX_WORKLOAD_NOTES_LENGTH) {
        throw new BadRequestException(`workloadNotes deve ter no máximo ${PeopleService.MAX_WORKLOAD_NOTES_LENGTH} caracteres.`)
      }
    }
  }

  /**
   * Um contrato só para criar e alterar: tira espaços e recusa nome vazio, função que é código de permissão e e-mail
   * inválido. `current` é o que já está gravado: valor antigo fora da regra não impede mudar outro campo.
   */
  private normalizeProfile<T extends Record<string, any>>(data: T, current?: { role: string; email: string | null }): T {
    this.validateProfilePatch(data)
    const patch: Record<string, any> = { ...data }
    for (const field of PROFILE_FIELDS) if (typeof patch[field] === 'string') patch[field] = patch[field].trim()
    if (patch.email === '') patch.email = null
    if (patch.role !== undefined && patch.role !== current?.role && ACCESS_ROLE_CODES.has(patch.role.toUpperCase())) {
      throw new BadRequestException('Esta função é um código de permissão. O papel de acesso é alterado em Configurações, Equipe e acessos.')
    }
    if (patch.email && patch.email !== current?.email && !isEmail(patch.email)) throw new BadRequestException('E-mail inválido.')
    return patch as T
  }

  private validateProfilePatch(data: any) {
    for (const [field, label] of [['name', 'Nome'], ['role', 'Função na equipe']] as const) {
      const value = data?.[field]
      if (value !== undefined && (typeof value !== 'string' || !value.trim())) throw new BadRequestException(`${label} é obrigatório.`)
    }
    const email = data?.email
    if (email !== undefined && email !== null && typeof email !== 'string') throw new BadRequestException('E-mail inválido.')
  }

  async listAssignees(orgId: string) {
    return this.prisma.person.findMany({
      where: { active: true, orgId },
      select: { id: true, name: true },
    })
  }

  async listActiveByOrg(orgId: string) {
    return this.prisma.person.findMany({
      where: {
        active: true,
        orgId,
      },
    })
  }

  async findWithContext(id: string, orgId: string) {
    const person = await this.prisma.person.findFirst({
      where: { id, orgId },
      include: {
        assignments: true,
        correctiveActions: true,
        // F2 · Lote 9: histórico limitado (antes carregava todos os eventos da pessoa).
        timelineEvents: {
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
      },
    })
    // F2 · Lote 9: pessoa de outra empresa (ou inexistente) responde 404, não 200 vazio.
    if (!person) throw new NotFoundException('Pessoa não encontrada')
    return person
  }

  async countUsersWithPerson(orgId: string) {
    if (!orgId) throw new BadRequestException("orgId é obrigatório")
    return this.prisma.person.count({
      where: { orgId, userId: { not: null } },
    })
  }

  async updatePerson(id: string, orgId: string, data: any, actor: ActorSession | null = null) {
    const actorUserId = actor?.userId ?? null
    this.validateProfilePatch(data)
    const scheduleChanged = data?.weeklyWorkSchedule !== undefined
    if (scheduleChanged && !actorUserId) throw new ForbiddenException('Administrador autenticado obrigatório para configurar jornada.')
    if (data?.active !== undefined || scheduleChanged) {
      if (data?.active !== undefined && typeof data.active !== 'boolean') throw new BadRequestException('active deve ser booleano.')
      return this.withActivityTransaction(orgId, actor, (tx, events) =>
        this.updatePersonRecord(id, orgId, data, tx, actorUserId, events),
      )
    }
    if (PROFILE_FIELDS.some(field => data?.[field] !== undefined)) {
      this.parseExpectedUpdatedAt(data?.expectedUpdatedAt)
      return this.prisma.$transaction(tx => this.updatePersonRecord(id, orgId, data, tx, actorUserId))
    }
    return this.updatePersonRecord(id, orgId, data, this.prisma, actorUserId)
  }

  private async updatePersonRecord(
    id: string, orgId: string, data: any,
    db: Prisma.TransactionClient, actorUserId: string | null, events: ActivityEvent[] = [],
  ) {
    const person = await db.person.findFirst({
      where: { id, orgId },
      select: { id: true, updatedAt: true, active: true, name: true, role: true, email: true, user: { select: { id: true, active: true } } },
    })
    if (!person) throw new NotFoundException('Pessoa não encontrada')
    const expectedUpdatedAt = this.parseExpectedUpdatedAt(data?.expectedUpdatedAt)
    this.validateCapacityPatch(data)
    const weeklyWorkSchedule = data?.weeklyWorkSchedule !== undefined ? normalizeWeeklyWorkSchedule(data.weeklyWorkSchedule) : undefined
    const activityChanged = data?.active !== undefined && data.active !== person.active
    if (activityChanged && !data.active) await this.assertCanDeactivate(db, id, orgId, actorUserId)
    const { expectedUpdatedAt: _expectedUpdatedAt, ...patch } = this.normalizeProfile(data ?? {}, person)
    const account = activityChanged ? person.user : null
    if (account?.active && data.active) {
      // Reativar a pessoa devolve o acesso da conta ligada a ela: vale a mesma regra de conceder acesso.
      if (actorUserId) await assertIdentityVerified(db, orgId, actorUserId)
      await assertSeatAvailable(db, orgId)
    }
    const mutation = await db.person.updateMany({
      where: { id, orgId, updatedAt: expectedUpdatedAt },
      data: {
        name: patch.name,
        role: patch.role,
        email: patch.email,
        active: patch.active,
        dailyServiceOrderCapacity: patch.dailyServiceOrderCapacity,
        dailyAppointmentCapacity: patch.dailyAppointmentCapacity,
        workloadNotes: patch.workloadNotes,
        ...(weeklyWorkSchedule !== undefined ? { weeklyWorkSchedule: weeklyWorkSchedule === null ? Prisma.DbNull : weeklyWorkSchedule } : {}),
      },
    })
    if (mutation.count !== 1) {
      const latest = await db.person.findFirst({
        where: { id, orgId },
        select: { id: true, updatedAt: true, active: true },
      })
      if (!latest) throw new NotFoundException('Pessoa não encontrada')
      throw new ConflictException({
        code: 'PERSON_CONCURRENT_MODIFICATION',
        message:
          'Pessoa foi alterada por outra operação. Recarregue antes de salvar.',
        details: {
          personId: latest.id,
          currentUpdatedAt: latest.updatedAt,
          active: latest.active,
        },
      })
    }
    if (account) {
      // Sessão emitida antes do desligamento não volta a valer quando a pessoa é reativada.
      await db.user.updateMany({ where: { id: account.id, orgId }, data: { sessionVersion: { increment: 1 } } })
      await markSessionsRevoked(db, account.id, orgId, data.active ? 'PERSON_REACTIVATED' : 'PERSON_DEACTIVATED')
    }
    const profileChanges = PROFILE_FIELDS.filter(field => patch[field] !== undefined && patch[field] !== person[field])
    if (profileChanges.length) {
      await db.auditEvent.create({ data: {
        orgId, personId: id, actorUserId, action: 'PERSON_UPDATED', entityType: 'Person', entityId: id,
        context: 'Dados da pessoa atualizados',
        metadata: Object.fromEntries(profileChanges.flatMap(field => [[`${field}Before`, person[field]], [`${field}After`, patch[field]]])),
      } })
    }
    if (weeklyWorkSchedule !== undefined) {
      await db.auditEvent.create({ data: {
        orgId, personId: id, actorUserId, action: 'PERSON_WORK_SCHEDULE_UPDATED',
        entityType: 'Person', entityId: id, metadata: { configured: weeklyWorkSchedule !== null },
      } })
    }
    if (activityChanged) {
      const action = data.active ? 'PERSON_REACTIVATED' : 'PERSON_DEACTIVATED'
      await db.auditEvent.create({ data: {
        orgId, personId: id, actorUserId, action,
        entityType: 'Person', entityId: id,
        metadata: { previouslyActive: person.active, active: data.active },
      } })
      const input = {
        orgId, personId: id, action,
        description: data.active ? 'Pessoa reativada' : 'Pessoa desativada (soft delete)',
        metadata: { actorUserId, active: data.active },
      }
      const event = await this.timeline.logInTransaction(input, db)
      events.push({ input, id: event.id })
    }
    return db.person.findFirst({ where: { id, orgId } })
  }

  private async withActivityTransaction<T>(
    orgId: string, actor: ActorSession | null,
    work: (tx: Prisma.TransactionClient, events: ActivityEvent[]) => Promise<T>,
  ): Promise<T> {
    const events: ActivityEvent[] = []
    const result = await this.prisma.$transaction(async tx => {
      await lockOrganization(tx, orgId)
      await assertActiveAdmin(tx, orgId, actor)
      return work(tx, events)
    })
    // External delivery only sees committed evidence, never a rolled-back event.
    for (const event of events) {
      await this.timeline.dispatchPersistedEventWebhook(event.input, event.id)
    }
    return result
  }

  private async assertCanDeactivate(tx: Prisma.TransactionClient, id: string, orgId: string, actorUserId: string | null) {
    const activeOS = await tx.serviceOrder.count({ where: {
      orgId, assignedToPersonId: id, status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] },
    } })
    // F2 · Lote 9: visitas futuras também impedem o desligamento — antes ficavam presas a uma pessoa inativa.
    const futureVisits = await tx.appointment.count({ where: {
      orgId, assignedToPersonId: id, status: { in: ['SCHEDULED', 'CONFIRMED'] }, endsAt: { gt: new Date() },
    } })
    if (activeOS > 0 || futureVisits > 0) {
      const parts = [activeOS ? `${activeOS} ordem(ns) de serviço ativa(s)` : null, futureVisits ? `${futureVisits} visita(s) futura(s)` : null].filter(Boolean).join(' e ')
      throw new BadRequestException({
        code: 'PERSON_HAS_PENDING_RESPONSIBILITIES',
        message: `Pessoa possui ${parts}. Transfira as responsabilidades antes de desativar.`,
        details: { activeServiceOrders: activeOS, futureAppointments: futureVisits },
      })
    }
    const admin = await tx.user.findFirst({ where: {
      orgId, active: true, role: 'ADMIN', person: { is: { id, orgId, active: true } },
    } })
    if (admin) {
      if (admin.id === actorUserId) {
        throw new BadRequestException('Peça a outro administrador para alterar seu próprio acesso.')
      }
      const others = await tx.user.count({ where: {
        orgId, id: { not: admin.id }, active: true, role: 'ADMIN', person: { is: { active: true } },
      } })
      if (others === 0) throw new BadRequestException('A organização deve manter pelo menos um administrador ativo.')
    }
  }

  /** Both entry points use the same transaction, protections and authoritative evidence. */
  async deactivatePerson(id: string, orgId: string, actor: ActorSession | null) {
    const actorUserId = actor?.userId ?? null
    return this.withActivityTransaction(orgId, actor, async (tx, events) => {
      const person = await tx.person.findFirst({ where: { id, orgId } })
      if (!person) throw new NotFoundException('Pessoa não encontrada')
      if (!person.active) return { ok: true, message: 'Pessoa já estava inativa', person }
      const updated = await this.updatePersonRecord(id, orgId, {
        active: false, expectedUpdatedAt: person.updatedAt.toISOString(),
      }, tx, actorUserId, events)
      return { ok: true, person: updated }
    })
  }

  async createPerson(params: {
    name: string
    role: string
    email?: string
    orgId: string
    createdBy: string
  }) {
    if (!params.name || !params.role) {
      throw new BadRequestException('Nome e papel são obrigatórios')
    }
    const profile = this.normalizeProfile({ name: params.name, role: params.role, email: params.email })

    const person = await this.prisma.person.create({
      data: {
        name: profile.name,
        role: profile.role,
        email: profile.email ?? null,
        active: true,
        riskScore: 0,
        orgId: params.orgId,
      },
    })

    await this.audit.log({
      personId: person.id,
      action: 'PERSON_CREATED',
      context: `Criada por ADMIN ${params.createdBy}`,
    })

    await this.timeline.log({
      orgId: params.orgId,
      action: 'PERSON_CREATED',
      personId: person.id,
      description: 'Pessoa criada no sistema',
      metadata: {
        createdBy: params.createdBy,
        role: profile.role,
      },
    })

    return person
  }
}
