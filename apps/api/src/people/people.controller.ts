import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common'
import { actorSession } from '../auth/actor-session'
import { PeopleService } from './people.service'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { Org } from '../auth/decorators/org.decorator'
import { User } from '../auth/decorators/user.decorator'
import { PeopleOperationalSummaryService, presentSummaryForManager } from './people-operational-summary.service'
import { canReadFinance } from '../auth/finance-roles'
import { PersonAvailabilityExceptionsService } from './person-availability-exceptions.service'

import { AgendaAvailabilityService } from './agenda-availability.service'
import { ResponsibilityTransferService } from './responsibility-transfer.service'

type CreatePersonDTO = {
  name: string
  role: string
  email?: string
}

@Controller('people')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PeopleController {
  constructor(
    private readonly people: PeopleService,
    private readonly operationalSummary: PeopleOperationalSummaryService,
    private readonly availabilityExceptions: PersonAvailabilityExceptionsService,
    private readonly agendaAvailability: AgendaAvailabilityService,
    private readonly transfers: ResponsibilityTransferService,
  ) {}

  /** F2 · Lote 9 — O.S. em aberto e visitas futuras da pessoa, com a disponibilidade do destino (prévia). */
  @Get(':personId/responsibilities')
  @Roles('ADMIN')
  responsibilities(@Param('personId') personId: string, @Org() orgId: string, @Query('targetPersonId') targetPersonId?: string) {
    return this.transfers.preview(orgId, personId, targetPersonId || null)
  }

  /** Transfere as responsabilidades para outra pessoa ou para "sem responsável" (triagem). */
  @Post(':personId/responsibilities/transfer')
  @Roles('ADMIN')
  transferResponsibilities(
    @Param('personId') personId: string,
    @Org() orgId: string,
    @User() user: any,
    @Body() body: { targetPersonId?: string | null; unassignConflicts?: boolean },
  ) {
    return this.transfers.transfer({
      orgId, fromPersonId: personId, targetPersonId: body?.targetPersonId ?? null, unassignConflicts: body?.unassignConflicts === true,
      actorUserId: user?.userId ?? null, actorPersonId: user?.personId ?? null,
    })
  }

  /**
   * 👑 ADMIN — lista pessoas ativas da organização
   * GET /people
   */
  @Get()
  @Roles('ADMIN')
  async list(@Org() orgId: string) {
    return this.people.listActiveByOrg(orgId)
  }


  /**
   * Leitura operacional tenant-scoped de responsáveis para telas com appointments:read.
   * Não expõe orgId do client e mantém o CRUD completo de /people restrito a ADMIN.
   * GET /people/assignees
   */
  @Get('assignees')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async listAssignees(@Org() orgId: string) {
    return this.people.listAssignees(orgId)
  }

  /**
   * 👑 ADMIN — métrica da organização autenticada
   * GET /people/stats/linked
   * IMPORTANTE: rota estática deve vir ANTES de :id para não ser capturada como parâmetro dinâmico.
   */
  @Get('stats/linked')
  @Roles('ADMIN')
  async countLinked(@Org() orgId: string) {
    return {
      count: await this.people.countUsersWithPerson(orgId),
    }
  }

  /**
   * 👑 ADMIN — resumo operacional real da equipe autenticada
   * GET /people/operational-summary
   */
  @Get('operational-summary')
  @Roles('ADMIN', 'MANAGER')
  async getOperationalSummary(@Org() orgId: string, @User() user: any) {
    // F2 · Lote 9 (aprovado): gestores leem o resumo operacional, sem dados administrativos ou pessoais.
    const summary = await this.operationalSummary.getSummary(orgId)
    return user?.role === 'ADMIN' ? summary : presentSummaryForManager(summary)
  }

  /**
   * F2 · Lote 12 — resumo operacional da própria pessoa (tela Meu perfil). Antes o perfil lia o resumo da equipe,
   * que operador e leitura não podem ler, e a seção ficava sempre em erro (403). Sem observações administrativas.
   */
  @Get('me/operational-summary')
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER')
  async getMyOperationalSummary(@Org() orgId: string, @User() user: any) {
    const personId = user?.personId ?? null
    if (!personId) return { people: [] }
    const summary = await this.operationalSummary.getSummary(orgId)
    const visible = user?.role === 'ADMIN' ? summary : presentSummaryForManager(summary)
    // F2 · Lote 13 (revisão Codex): STAFF e VIEWER não leem valores financeiros (§34), nem os das próprias O.S.
    const ownFinance = canReadFinance(user?.role)
    return {
      people: (visible.people ?? [])
        .filter((person: any) => person.personId === personId)
        .map((person: any) => (ownFinance ? person : { ...person, finance: null })),
      dayReference: (visible as any).dayReference,
    }
  }

  /** ADMIN — projeção de horários por pessoa e dia civil; não confirma reservas. */
  @Get(':personId/agenda-availability')
  @Roles('ADMIN')
  async getAgendaAvailability(@Param('personId') personId: string, @Org() orgId: string, @Query('date') date: string) {
    return this.agendaAvailability.getDay(orgId, personId, date)
  }

  /** 👑 ADMIN — lista indisponibilidades temporárias tenant-scoped. */
  @Get(':personId/availability-exceptions')
  @Roles('ADMIN')
  async listAvailabilityExceptions(@Param('personId') personId: string, @Org() orgId: string) {
    return this.availabilityExceptions.list(personId, orgId)
  }

  /** 👑 ADMIN — cria indisponibilidade temporária tenant-scoped. */
  @Post(':personId/availability-exceptions')
  @Roles('ADMIN')
  async createAvailabilityException(
    @Param('personId') personId: string,
    @Org() orgId: string,
    @Body() body: { startsAt: string; endsAt: string; reason?: string | null },
  ) {
    return this.availabilityExceptions.create(personId, orgId, body)
  }

  /** 👑 ADMIN — remove indisponibilidade temporária tenant-scoped. */
  @Delete(':personId/availability-exceptions/:exceptionId')
  @Roles('ADMIN')
  async deleteAvailabilityException(
    @Param('personId') personId: string,
    @Param('exceptionId') exceptionId: string,
    @Org() orgId: string,
  ) {
    return this.availabilityExceptions.delete(personId, exceptionId, orgId)
  }

  /**
   * 👑 ADMIN — detalhe completo da pessoa
   * GET /people/:id
   */
  @Get(':id')
  @Roles('ADMIN')
  async get(@Param('id') id: string, @Org() orgId: string) {
    return this.people.findWithContext(id, orgId)
  }

  /**
   * 👑 ADMIN — cria pessoa (ATO FUNDADOR)
   * POST /people
   */
  @Post()
  @Roles('ADMIN')
  async create(
    @Body() body: CreatePersonDTO,
    @Org() orgId: string,
    @User() user: any,
  ) {
    return this.people.createPerson({
      name: body.name,
      role: body.role,
      email: body.email,
      orgId,
      createdBy: user.userId,
    })
  }

  /**
   * 👑 ADMIN — atualiza pessoa
   * PATCH /people/:id
   */
  @Patch(':id')
  @Roles('ADMIN')
  async update(
    @Param('id') id: string,
    @Org() orgId: string,
    @Body() body: any,
    @User() user: any,
  ) {
    return this.people.updatePerson(id, orgId, body, actorSession(user))
  }

  /**
   * 👑 ADMIN — desativa pessoa (soft delete)
   * DELETE /people/:id
   * Não remove do banco; apenas marca active = false e gera audit + timeline.
   * Regra: pessoa com OS ativa não pode ser desativada.
   */
  @Delete(':id')
  @Roles('ADMIN')
  async deactivate(
    @Param('id') id: string,
    @Org() orgId: string,
    @User() user: any,
  ) {
    return this.people.deactivatePerson(id, orgId, actorSession(user))
  }
}
