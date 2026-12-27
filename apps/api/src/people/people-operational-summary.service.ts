import { Injectable, NotFoundException } from "@nestjs/common";
import { zonedDayBounds } from "../common/zoned-day";
import {
  AppointmentStatus,
  ChargeStatus,
  ServiceOrderStatus,
  WhatsAppConversationStatus,
  WhatsAppMessageStatus,
} from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

export type PeopleLoadStatus = "IDLE" | "NORMAL" | "BUSY" | "OVERLOADED";
export type PeopleCapacityStatus =
  | "UNDER_CAPACITY"
  | "AT_CAPACITY"
  | "OVER_CAPACITY";
export type PeopleAvailabilityStatus =
  | "AVAILABLE"
  | "UNAVAILABLE_NOW"
  | "UNAVAILABLE_SOON";
export type PeopleOperationalStatus =
  | "NORMAL"
  | "ATENÇÃO"
  | "RISCO"
  | "CRÍTICO";
export type PeoplePriority = "P0" | "P1" | "P2" | "P3";

const OPEN_SERVICE_ORDER_STATUSES: ServiceOrderStatus[] = [
  ServiceOrderStatus.OPEN,
  ServiceOrderStatus.ASSIGNED,
  ServiceOrderStatus.IN_PROGRESS,
];

const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  AppointmentStatus.SCHEDULED,
  AppointmentStatus.CONFIRMED,
];

/**
 * Semântica auditável da Fase 2 de Pessoas:
 * - período padrão: últimos 30 dias a partir de now;
 * - attendedCustomersCount: clientes com O.S. concluída pela pessoa no período;
 * - completedServiceOrdersCount: O.S. concluídas atribuídas à pessoa no período;
 * - averageCompletionMinutes: apenas O.S. concluídas com startedAt e finishedAt;
 * - completionRatePct: concluídas / (concluídas + canceladas + abertas no período);
 * Fase 3 controlada:
 * - financeiro confiável somente por Payment -> Charge -> ServiceOrder.assignedToPersonId;
 * - WhatsApp confiável somente por Person.userId -> WhatsAppConversation.assignedUserId;
 * - não infere comissão, venda, autoria comercial, produtividade financeira ou vínculo por cliente sem trilha auditável.
 */
const PEOPLE_OPERATIONAL_SUMMARY_PERIOD_DAYS = 30;
const PEOPLE_OPERATIONAL_SUMMARY_LIMITS = {
  nextAppointments: 3,
  recentServiceOrders: 3,
  lastEvents: 5,
} as const;

export function calculatePeopleLoadStatus(input: {
  openServiceOrdersCount: number;
  overdueServiceOrdersCount: number;
  futureAppointmentsCount: number;
  todayAppointmentsCount: number;
}): PeopleLoadStatus {
  if (input.overdueServiceOrdersCount > 0) return "OVERLOADED";
  if (
    input.openServiceOrdersCount >= 8 ||
    input.futureAppointmentsCount >= 8 ||
    input.todayAppointmentsCount >= 5
  )
    return "OVERLOADED";
  if (input.openServiceOrdersCount === 0 && input.futureAppointmentsCount === 0)
    return "IDLE";
  if (
    input.openServiceOrdersCount >= 5 ||
    input.futureAppointmentsCount >= 5 ||
    input.todayAppointmentsCount >= 3
  )
    return "BUSY";
  return "NORMAL";
}

function calculateUsagePct(
  current: number,
  capacity: number | null,
): number | null {
  if (!capacity || capacity <= 0) return null;
  return Math.round((current / capacity) * 100);
}

export function calculatePeopleAvailability(input: {
  exceptions: Array<{
    id: string;
    startsAt: Date;
    endsAt: Date;
    reason: string | null;
  }>;
  now: Date;
}) {
  const current =
    input.exceptions.find(
      (exception) =>
        exception.startsAt <= input.now && exception.endsAt > input.now,
    ) ?? null;
  const next =
    input.exceptions.find((exception) => exception.startsAt > input.now) ??
    null;
  const soonUntil = new Date(input.now.getTime() + 48 * 60 * 60 * 1000);
  const availabilityStatus: PeopleAvailabilityStatus = current
    ? "UNAVAILABLE_NOW"
    : next && next.startsAt <= soonUntil
      ? "UNAVAILABLE_SOON"
      : "AVAILABLE";
  const serialize = (exception: typeof current) =>
    exception
      ? {
          id: exception.id,
          startsAt: exception.startsAt.toISOString(),
          endsAt: exception.endsAt.toISOString(),
          reason: exception.reason,
        }
      : null;
  return {
    availabilityStatus,
    currentAvailabilityException: serialize(current),
    nextAvailabilityException: serialize(next),
  };
}

export function calculatePeopleCapacityStatus(input: {
  openServiceOrdersCount: number;
  todayAppointmentsCount: number;
  dailyServiceOrderCapacity: number | null;
  dailyAppointmentCapacity: number | null;
}): PeopleCapacityStatus {
  const { dailyServiceOrderCapacity, dailyAppointmentCapacity } = input;
  if (!dailyServiceOrderCapacity || !dailyAppointmentCapacity)
    return "AT_CAPACITY";
  if (
    input.openServiceOrdersCount > dailyServiceOrderCapacity ||
    input.todayAppointmentsCount > dailyAppointmentCapacity
  )
    return "OVER_CAPACITY";
  if (
    input.openServiceOrdersCount === dailyServiceOrderCapacity ||
    input.todayAppointmentsCount === dailyAppointmentCapacity
  )
    return "AT_CAPACITY";
  return "UNDER_CAPACITY";
}

export function derivePeopleOperationalIntervention(input: {
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED" | "INVITED";
  openServiceOrdersCount: number;
  overdueServiceOrdersCount: number;
  todayAppointmentsCount: number;
  futureAppointmentsCount: number;
  loadStatus: PeopleLoadStatus;
  capacityStatus: PeopleCapacityStatus;
  availabilityStatus: PeopleAvailabilityStatus;
}): {
  operationalStatus: PeopleOperationalStatus;
  priority: PeoplePriority;
  interventionReason: string | null;
  recommendedActionLabel: string | null;
  recommendedActionTarget:
    | "PERSON"
    | "SERVICE_ORDERS"
    | "APPOINTMENTS"
    | "TIMELINE"
    | null;
} {
  const hasActiveLoad =
    input.openServiceOrdersCount > 0 ||
    input.todayAppointmentsCount > 0 ||
    input.futureAppointmentsCount > 0;
  if (
    (input.status === "INACTIVE" || input.status === "SUSPENDED") &&
    hasActiveLoad
  ) {
    return {
      operationalStatus: "CRÍTICO",
      priority: "P0",
      interventionReason:
        "Pessoa inativa ou suspensa mantém O.S. ou agendamentos ativos.",
      recommendedActionLabel: "Revisar responsável",
      recommendedActionTarget: "PERSON",
    };
  }
  if (input.overdueServiceOrdersCount > 0) {
    return {
      operationalStatus: "RISCO",
      priority: "P1",
      interventionReason: `${input.overdueServiceOrdersCount} O.S. atrasada(s) atribuída(s).`,
      recommendedActionLabel: "Ver O.S. atrasadas",
      recommendedActionTarget: "SERVICE_ORDERS",
    };
  }
  if (
    input.loadStatus === "OVERLOADED" ||
    input.capacityStatus === "OVER_CAPACITY"
  ) {
    return {
      operationalStatus: "RISCO",
      priority: "P1",
      interventionReason: "Carga atual acima da capacidade planejada.",
      recommendedActionLabel: "Revisar atribuições",
      recommendedActionTarget: "SERVICE_ORDERS",
    };
  }
  if (input.availabilityStatus === "UNAVAILABLE_NOW") {
    return {
      operationalStatus: "RISCO",
      priority: "P2",
      interventionReason:
        "Pessoa indisponível agora com impacto potencial na agenda.",
      recommendedActionLabel: "Ver agenda",
      recommendedActionTarget: "APPOINTMENTS",
    };
  }
  if (!hasActiveLoad) {
    return {
      operationalStatus: "NORMAL",
      priority: "P3",
      interventionReason: "Sem carga ativa atribuída.",
      recommendedActionLabel: null,
      recommendedActionTarget: null,
    };
  }
  if (
    input.loadStatus === "BUSY" ||
    input.capacityStatus === "AT_CAPACITY" ||
    input.availabilityStatus === "UNAVAILABLE_SOON"
  ) {
    return {
      operationalStatus: "ATENÇÃO",
      priority: "P2",
      interventionReason:
        "Pessoa perto do limite operacional ou com indisponibilidade próxima.",
      recommendedActionLabel: "Acompanhar capacidade",
      recommendedActionTarget: "TIMELINE",
    };
  }
  return {
    operationalStatus: "NORMAL",
    priority: "P3",
    interventionReason: null,
    recommendedActionLabel: null,
    recommendedActionTarget: null,
  };
}

function buildOperationalSummaryText(input: {
  name: string;
  openServiceOrdersCount: number;
  todayAppointmentsCount: number;
  overdueServiceOrdersCount: number;
}) {
  if (input.openServiceOrdersCount === 0 && input.todayAppointmentsCount === 0)
    return `${input.name} está sem carga operacional ativa.`;
  if (input.overdueServiceOrdersCount > 0)
    return `${input.name} executa ${input.openServiceOrdersCount} O.S. aberta(s), com ${input.overdueServiceOrdersCount} atraso(s).`;
  return `${input.name} executa ${input.openServiceOrdersCount} O.S. aberta(s) e ${input.todayAppointmentsCount} agendamento(s) hoje.`;
}

function buildCapacitySummaryText(input: {
  serviceOrderCapacityUsagePct: number | null;
  appointmentCapacityUsagePct: number | null;
  capacityStatus: PeopleCapacityStatus;
}) {
  if (
    input.serviceOrderCapacityUsagePct == null &&
    input.appointmentCapacityUsagePct == null
  )
    return "Capacidade diária não configurada; uso percentual indisponível.";
  return `Capacidade ${input.capacityStatus}: O.S. ${input.serviceOrderCapacityUsagePct ?? "indisponível"}%, agenda ${input.appointmentCapacityUsagePct ?? "indisponível"}%.`;
}

function buildRiskSummaryText(input: {
  interventionReason: string | null;
  operationalStatus: PeopleOperationalStatus;
}) {
  return (
    input.interventionReason ??
    (input.operationalStatus === "NORMAL"
      ? "Nenhum risco operacional obrigatório identificado."
      : "Sinal operacional requer acompanhamento.")
  );
}

@Injectable()
export class PeopleOperationalSummaryService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(orgId: string, now = new Date()) {
    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { timezone: true },
    });
    if (!organization) throw new NotFoundException("Organização não encontrada.");
    const { start: todayStart, end: tomorrowStart } = zonedDayBounds(now, organization.timezone);
    const dayReference = {
      timezone: organization.timezone,
      from: todayStart.toISOString(),
      toExclusive: tomorrowStart.toISOString(),
    };
    const periodStart = new Date(now);
    periodStart.setDate(
      periodStart.getDate() - PEOPLE_OPERATIONAL_SUMMARY_PERIOD_DAYS,
    );

    const people = await this.prisma.person.findMany({
      where: { orgId },
      select: {
        id: true,
        name: true,
        role: true,
        active: true,
        dailyServiceOrderCapacity: true,
        dailyAppointmentCapacity: true,
        workloadNotes: true,
        riskScore: true,
        operationalRiskScore: true,
        operationalState: true,
        userId: true,
      },
      orderBy: { name: "asc" },
    });
    const personIds = people.map((person) => person.id);

    if (personIds.length === 0) return { dayReference, unassigned: await this.unassignedWork(orgId, now), people: [] };

    // Os últimos de cada pessoa. Com um limite único para a equipe, quem trabalhava muito escondia a atividade dos outros.
    const lastEventIds = (await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT e.id FROM unnest(${personIds}::text[]) AS p(id), LATERAL (
        SELECT t."id" FROM "TimelineEvent" t WHERE t."personId" = p.id AND t."orgId" = ${orgId}
        ORDER BY t."createdAt" DESC LIMIT ${PEOPLE_OPERATIONAL_SUMMARY_LIMITS.lastEvents}
      ) e`).map((event) => event.id);

    const [
      serviceOrders,
      serviceOrdersInPeriod,
      recentServiceOrders,
      appointments,
      nextAppointments,
      lastEvents,
      availabilityExceptions,
      chargesForAssignedServiceOrders,
      paymentsForAssignedServiceOrders,
      assignedWhatsAppConversations,
      assignedWhatsAppMessages,
    ] = await Promise.all([
      this.prisma.serviceOrder.findMany({
        where: {
          orgId,
          assignedToPersonId: { in: personIds },
          status: { in: OPEN_SERVICE_ORDER_STATUSES },
        },
        select: { assignedToPersonId: true, dueDate: true, customerId: true },
      }),
      this.prisma.serviceOrder.findMany({
        where: {
          orgId,
          assignedToPersonId: { in: personIds },
          createdAt: { gte: periodStart },
        },
        select: {
          assignedToPersonId: true,
          status: true,
          startedAt: true,
          finishedAt: true,
          customerId: true,
        },
      }),
      this.prisma.serviceOrder.findMany({
        where: { orgId, assignedToPersonId: { in: personIds } },
        select: {
          id: true,
          assignedToPersonId: true,
          status: true,
          dueDate: true,
          finishedAt: true,
          customer: { select: { name: true } },
        },
        orderBy: { updatedAt: "desc" },
        take:
          personIds.length *
          PEOPLE_OPERATIONAL_SUMMARY_LIMITS.recentServiceOrders,
      }),
      this.prisma.appointment.findMany({
        where: {
          orgId,
          assignedToPersonId: { in: personIds },
          status: { in: ACTIVE_APPOINTMENT_STATUSES },
          startsAt: { gte: todayStart },
        },
        select: { assignedToPersonId: true, startsAt: true },
      }),
      this.prisma.appointment.findMany({
        where: {
          orgId,
          assignedToPersonId: { in: personIds },
          status: { in: ACTIVE_APPOINTMENT_STATUSES },
          startsAt: { gte: now },
        },
        select: {
          id: true,
          assignedToPersonId: true,
          startsAt: true,
          status: true,
          customer: { select: { name: true } },
        },
        orderBy: { startsAt: "asc" },
        take:
          personIds.length * PEOPLE_OPERATIONAL_SUMMARY_LIMITS.nextAppointments,
      }),
      this.prisma.timelineEvent.findMany({
        where: { orgId, id: { in: lastEventIds } },
        select: {
          id: true,
          personId: true,
          action: true,
          description: true,
          customerId: true,
          serviceOrderId: true,
          appointmentId: true,
          chargeId: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.personAvailabilityException.findMany({
        where: { orgId, personId: { in: personIds }, endsAt: { gt: now } },
        select: {
          id: true,
          personId: true,
          startsAt: true,
          endsAt: true,
          reason: true,
        },
        orderBy: { startsAt: "asc" },
      }),
      this.prisma.charge.findMany({
        where: {
          orgId,
          serviceOrderId: { not: null },
          serviceOrder: { assignedToPersonId: { in: personIds }, orgId },
          OR: [
            { createdAt: { gte: periodStart } },
            { dueDate: { gte: periodStart } },
            { paidAt: { gte: periodStart } },
          ],
        },
        select: {
          id: true,
          amountCents: true,
          status: true,
          dueDate: true,
          serviceOrder: { select: { assignedToPersonId: true } },
          // F2 · Lote 13 (revisão Codex): todos os pagamentos da cobrança (não só os do período), para o saldo.
          payments: { select: { amountCents: true } },
        },
      }),
      this.prisma.payment.findMany({
        where: {
          orgId,
          paidAt: { gte: periodStart },
          charge: {
            orgId,
            serviceOrderId: { not: null },
            serviceOrder: { assignedToPersonId: { in: personIds }, orgId },
          },
        },
        select: {
          amountCents: true,
          charge: {
            select: { serviceOrder: { select: { assignedToPersonId: true } } },
          },
        },
      }),
      this.prisma.whatsAppConversation.findMany({
        where: {
          orgId,
          assignedUserId: {
            in: people
              .map((person) => person.userId)
              .filter((userId): userId is string => Boolean(userId)),
          },
          updatedAt: { gte: periodStart },
        },
        select: {
          id: true,
          assignedUserId: true,
          status: true,
          lastMessageAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.whatsAppMessage.findMany({
        where: {
          orgId,
          conversationId: { not: null },
          createdAt: { gte: periodStart },
          conversation: {
            orgId,
            assignedUserId: {
              in: people
                .map((person) => person.userId)
                .filter((userId): userId is string => Boolean(userId)),
            },
          },
        },
        select: {
          status: true,
          conversation: { select: { assignedUserId: true } },
        },
      }),
    ]);

    const unassigned = await this.unassignedWork(orgId, now);
    // F2 · Lote 9: visitas futuras que caem dentro de uma ausência registrada (precisam ser remarcadas ou transferidas).
    const absenceEnd = availabilityExceptions.reduce((max, e) => (e.endsAt > max ? e.endsAt : max), now);
    const visitsInAbsenceWindow = availabilityExceptions.length
      ? await this.prisma.appointment.findMany({
          where: { orgId, assignedToPersonId: { in: personIds }, status: { in: ACTIVE_APPOINTMENT_STATUSES }, endsAt: { gt: now }, startsAt: { lt: absenceEnd } },
          select: { assignedToPersonId: true, startsAt: true, endsAt: true },
          take: 2000,
        })
      : [];
    const futureVisitsByPerson = new Map<string, number>();
    for (const visit of nextAppointments) if (visit.assignedToPersonId) futureVisitsByPerson.set(visit.assignedToPersonId, (futureVisitsByPerson.get(visit.assignedToPersonId) ?? 0) + 1);

    const lastActivityByPersonId = new Map<string, Date>();
    for (const event of lastEvents) {
      if (event.personId && !lastActivityByPersonId.has(event.personId))
        lastActivityByPersonId.set(event.personId, event.createdAt);
    }

    return {
      dayReference,
      unassigned,
      people: people.map((person) => {
        const assignedServiceOrders = serviceOrders.filter(
          (order) => order.assignedToPersonId === person.id,
        );
        const assignedAppointments = appointments.filter(
          (appointment) => appointment.assignedToPersonId === person.id,
        );
        const periodServiceOrders = serviceOrdersInPeriod.filter(
          (order) => order.assignedToPersonId === person.id,
        );
        const completedPeriodServiceOrders = periodServiceOrders.filter(
          (order) => order.status === ServiceOrderStatus.DONE,
        );
        const completionDenominator = periodServiceOrders.filter((order) =>
          [
            ServiceOrderStatus.DONE,
            ServiceOrderStatus.CANCELED,
            ...OPEN_SERVICE_ORDER_STATUSES,
          ].includes(order.status),
        ).length;
        const completedWithDuration = completedPeriodServiceOrders.filter(
          (order) => order.startedAt && order.finishedAt,
        );
        const averageCompletionMinutes =
          completedWithDuration.length > 0
            ? Math.round(
                completedWithDuration.reduce(
                  (sum, order) =>
                    sum +
                    (order.finishedAt!.getTime() - order.startedAt!.getTime()) /
                      60000,
                  0,
                ) / completedWithDuration.length,
              )
            : null;
        const overdueServiceOrdersCount = assignedServiceOrders.filter(
          (order) => order.dueDate && order.dueDate < now,
        ).length;
        const futureAppointmentsCount = assignedAppointments.filter(
          (appointment) => appointment.startsAt > now,
        ).length;
        const todayAppointmentsCount = assignedAppointments.filter(
          (appointment) =>
            appointment.startsAt >= todayStart &&
            appointment.startsAt < tomorrowStart,
        ).length;
        const load = {
          openServiceOrdersCount: assignedServiceOrders.length,
          overdueServiceOrdersCount,
          futureAppointmentsCount,
          todayAppointmentsCount,
        };
        const openCustomerIds = new Set(
          assignedServiceOrders.map((order) => order.customerId),
        );
        const activeCustomerIds = new Set(
          [...serviceOrders, ...serviceOrdersInPeriod]
            .filter((order) => order.assignedToPersonId === person.id)
            .map((order) => order.customerId),
        );
        const attendedCustomerIds = new Set(
          completedPeriodServiceOrders.map((order) => order.customerId),
        );
        const overdueCustomerIds = new Set(
          assignedServiceOrders
            .filter((order) => order.dueDate && order.dueDate < now)
            .map((order) => order.customerId),
        );
        const loadStatus = calculatePeopleLoadStatus(load);
        const availability = calculatePeopleAvailability({
          exceptions: availabilityExceptions.filter(
            (exception) => exception.personId === person.id,
          ),
          now,
        });
        const serviceOrderCapacityUsagePct = calculateUsagePct(
          load.openServiceOrdersCount,
          person.dailyServiceOrderCapacity,
        );
        const appointmentCapacityUsagePct = calculateUsagePct(
          load.todayAppointmentsCount,
          person.dailyAppointmentCapacity,
        );
        const capacityStatus = calculatePeopleCapacityStatus({
          openServiceOrdersCount: load.openServiceOrdersCount,
          todayAppointmentsCount: load.todayAppointmentsCount,
          dailyServiceOrderCapacity: person.dailyServiceOrderCapacity,
          dailyAppointmentCapacity: person.dailyAppointmentCapacity,
        });
        const capacity = {
          dailyServiceOrderCapacity: person.dailyServiceOrderCapacity,
          dailyAppointmentCapacity: person.dailyAppointmentCapacity,
          workloadNotes: person.workloadNotes,
          serviceOrderCapacityUsagePct,
          appointmentCapacityUsagePct,
          capacityStatus,
        };
        const status = person.active ? "ACTIVE" : "INACTIVE";
        const intervention = derivePeopleOperationalIntervention({
          status,
          ...load,
          loadStatus,
          capacityStatus,
          availabilityStatus: availability.availabilityStatus,
        });
        // Pendente e vencido são o SALDO de cada cobrança (valor − pagamentos registrados), como no Financeiro.
        const personCharges = chargesForAssignedServiceOrders
          .filter((charge) => charge.serviceOrder?.assignedToPersonId === person.id)
          .map(({ payments, ...charge }) => ({
            ...charge,
            amountCents: Math.max(0, charge.amountCents - (payments ?? []).reduce((sum, payment) => sum + payment.amountCents, 0)),
          }));
        const finance = {
          receivedAmountFromAssignedServiceOrders:
            paymentsForAssignedServiceOrders
              .filter(
                (payment) =>
                  payment.charge.serviceOrder?.assignedToPersonId === person.id,
              )
              .reduce((sum, payment) => sum + payment.amountCents, 0),
          pendingAmountFromAssignedServiceOrders: personCharges
            .filter((charge) => charge.status === ChargeStatus.PENDING)
            .reduce((sum, charge) => sum + charge.amountCents, 0),
          overdueAmountFromAssignedServiceOrders: personCharges
            .filter(
              (charge) =>
                charge.status === ChargeStatus.OVERDUE ||
                (charge.status === ChargeStatus.PENDING &&
                  charge.dueDate < now),
            )
            .reduce((sum, charge) => sum + charge.amountCents, 0),
          paidChargesCountFromAssignedServiceOrders: personCharges.filter(
            (charge) => charge.status === ChargeStatus.PAID,
          ).length,
          pendingChargesCountFromAssignedServiceOrders: personCharges.filter(
            (charge) => charge.status === ChargeStatus.PENDING,
          ).length,
          overdueChargesCountFromAssignedServiceOrders: personCharges.filter(
            (charge) =>
              charge.status === ChargeStatus.OVERDUE ||
              (charge.status === ChargeStatus.PENDING && charge.dueDate < now),
          ).length,
          financeAttributionNote:
            "Valores relacionados somente a cobranças e pagamentos vinculados a O.S. atribuídas; não representam comissão, venda atribuída ou produtividade financeira.",
        };
        const personConversations = person.userId
          ? assignedWhatsAppConversations.filter(
              (conversation) => conversation.assignedUserId === person.userId,
            )
          : [];
        const personMessages = person.userId
          ? assignedWhatsAppMessages.filter(
              (message) =>
                message.conversation?.assignedUserId === person.userId,
            )
          : [];
        const lastConversationAt = personConversations
          .map(
            (conversation) =>
              conversation.lastMessageAt ?? conversation.updatedAt,
          )
          .sort((a, b) => b.getTime() - a.getTime())[0];
        const whatsapp = person.userId
          ? {
              assignedConversationsCount: personConversations.length,
              waitingOperatorConversationsCount: personConversations.filter(
                (conversation) =>
                  conversation.status ===
                  WhatsAppConversationStatus.WAITING_OPERATOR,
              ).length,
              failedMessagesCount: personMessages.filter(
                (message) => message.status === WhatsAppMessageStatus.FAILED,
              ).length,
              sentMessagesCount: personMessages.filter(
                (message) =>
                  message.status === WhatsAppMessageStatus.SENT ||
                  message.status === WhatsAppMessageStatus.DELIVERED ||
                  message.status === WhatsAppMessageStatus.READ,
              ).length,
              lastConversationAt: lastConversationAt?.toISOString() ?? null,
              whatsappAttributionNote:
                "Conversas e mensagens contadas somente quando Person.userId corresponde ao assignedUserId da conversa.",
            }
          : null;

        const appointmentsInAbsenceCount = visitsInAbsenceWindow.filter(
          (visit) => visit.assignedToPersonId === person.id && availabilityExceptions.some(
            (e) => e.personId === person.id && e.startsAt < visit.endsAt && e.endsAt > visit.startsAt,
          ),
        ).length;
        return {
          personId: person.id,
          name: person.name,
          role: person.role,
          status,
          appointmentsInAbsenceCount,
          // Inativa com pendências: só ocorre em dados anteriores à trava do Lote 9; aparece para transferir.
          pendingWhileInactive: !person.active && (assignedServiceOrders.length > 0 || (futureVisitsByPerson.get(person.id) ?? 0) > 0),
          ...load,
          ...capacity,
          ...availability,
          lastActivityAt:
            lastActivityByPersonId.get(person.id)?.toISOString() ?? null,
          loadStatus,
          ...intervention,
          operationalSummaryText: buildOperationalSummaryText({
            name: person.name,
            ...load,
          }),
          capacitySummaryText: buildCapacitySummaryText({
            serviceOrderCapacityUsagePct,
            appointmentCapacityUsagePct,
            capacityStatus,
          }),
          riskSummaryText: buildRiskSummaryText(intervention),
          customers: {
            activeCustomersCount: activeCustomerIds.size,
            attendedCustomersCount: attendedCustomerIds.size,
            customersWithOpenServiceOrdersCount: openCustomerIds.size,
            customersWithOverdueServiceOrdersCount: overdueCustomerIds.size,
          },
          appointments: {
            nextAppointments: nextAppointments
              .filter(
                (appointment) => appointment.assignedToPersonId === person.id,
              )
              .slice(0, PEOPLE_OPERATIONAL_SUMMARY_LIMITS.nextAppointments)
              .map((appointment) => ({
                id: appointment.id,
                customerName:
                  appointment.customer?.name ?? "Cliente não informado",
                startsAt: appointment.startsAt.toISOString(),
                status: appointment.status,
              })),
            delayedAppointmentsCount: null,
            conflictsCount: null,
          },
          serviceOrders: {
            completedServiceOrdersCount: completedPeriodServiceOrders.length,
            averageCompletionMinutes,
            completionRatePct:
              completionDenominator === 0
                ? null
                : Math.round(
                    (completedPeriodServiceOrders.length /
                      completionDenominator) *
                      100,
                  ),
            recentServiceOrders: recentServiceOrders
              .filter((order) => order.assignedToPersonId === person.id)
              .slice(0, PEOPLE_OPERATIONAL_SUMMARY_LIMITS.recentServiceOrders)
              .map((order) => ({
                id: order.id,
                number: order.id,
                customerName: order.customer?.name ?? "Cliente não informado",
                status: order.status,
                dueAt: order.dueDate?.toISOString() ?? null,
                completedAt: order.finishedAt?.toISOString() ?? null,
              })),
          },
          timeline: {
            lastEvents: lastEvents
              .filter((event) => event.personId === person.id)
              .slice(0, PEOPLE_OPERATIONAL_SUMMARY_LIMITS.lastEvents)
              .map((event) => ({
                id: event.id,
                eventType: event.action,
                entityType: event.serviceOrderId
                  ? "SERVICE_ORDER"
                  : event.appointmentId
                    ? "APPOINTMENT"
                    : event.customerId
                      ? "CUSTOMER"
                      : event.chargeId
                        ? "CHARGE"
                        : null,
                entityId:
                  event.serviceOrderId ??
                  event.appointmentId ??
                  event.customerId ??
                  event.chargeId ??
                  null,
                title: event.description ?? event.action,
                description: event.description,
                createdAt: event.createdAt.toISOString(),
              })),
          },
          finance,
          whatsapp,
          risk: {
            riskScore: person.riskScore ?? null,
            operationalRiskScore: person.operationalRiskScore ?? null,
            operationalState: person.operationalState ?? null,
            riskTrend: null,
            riskReasons: [intervention.interventionReason, person.workloadNotes]
              .filter((reason): reason is string => Boolean(reason))
              .slice(0, 3),
          },
        };
      }),
    };
  }

  /** F2 · Lote 9: trabalho sem responsável (O.S. em aberto e visitas futuras), com os mais urgentes primeiro. */
  private async unassignedWork(orgId: string, now: Date) {
    const [orders, overdueOrders, visits, orderItems, visitItems] = await Promise.all([
      this.prisma.serviceOrder.count({ where: { orgId, assignedToPersonId: null, status: { in: OPEN_SERVICE_ORDER_STATUSES } } }),
      this.prisma.serviceOrder.count({ where: { orgId, assignedToPersonId: null, status: { in: OPEN_SERVICE_ORDER_STATUSES }, dueDate: { lt: now } } }),
      this.prisma.appointment.count({ where: { orgId, assignedToPersonId: null, status: { in: ACTIVE_APPOINTMENT_STATUSES }, endsAt: { gt: now } } }),
      this.prisma.serviceOrder.findMany({
        where: { orgId, assignedToPersonId: null, status: { in: OPEN_SERVICE_ORDER_STATUSES } },
        select: { id: true, title: true, dueDate: true, customer: { select: { name: true } } },
        orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        take: 5,
      }),
      this.prisma.appointment.findMany({
        where: { orgId, assignedToPersonId: null, status: { in: ACTIVE_APPOINTMENT_STATUSES }, endsAt: { gt: now } },
        select: { id: true, startsAt: true, customer: { select: { name: true } } },
        orderBy: { startsAt: "asc" },
        take: 5,
      }),
    ]);
    return {
      serviceOrders: orders,
      overdueServiceOrders: overdueOrders,
      appointments: visits,
      items: [
        ...orderItems.map((o) => ({ type: "SERVICE_ORDER" as const, id: o.id, title: o.title, customerName: o.customer?.name ?? null, at: o.dueDate?.toISOString() ?? null, overdue: Boolean(o.dueDate && o.dueDate < now) })),
        ...visitItems.map((v) => ({ type: "APPOINTMENT" as const, id: v.id, title: "Visita", customerName: v.customer?.name ?? null, at: v.startsAt.toISOString(), overdue: false })),
      ],
    };
  }
}


/**
 * F2 · Lote 9 (aprovado em 23/12) — resumo da equipe para gestores. Mantém carga, capacidade, disponibilidade e
 * valores (gestor já lê o Financeiro, §34), mas retira o que é administrativo ou pessoal: motivo das ausências,
 * anotações internas de carga e pontuações de risco/governança.
 */
export function presentSummaryForManager<T extends { people: any[] }>(summary: T): T {
  const hideReason = (exception: any) => (exception ? { ...exception, reason: null } : exception);
  return {
    ...summary,
    people: summary.people.map((person) => ({
      ...person,
      workloadNotes: null,
      currentAvailabilityException: hideReason(person.currentAvailabilityException),
      nextAvailabilityException: hideReason(person.nextAvailabilityException),
      exceptions: Array.isArray(person.exceptions) ? person.exceptions.map(hideReason) : person.exceptions,
      risk: person.risk ? { riskScore: null, operationalRiskScore: null, operationalState: person.risk.operationalState ?? null, riskTrend: null, riskReasons: [] } : person.risk,
    })),
  };
}
