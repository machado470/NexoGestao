import { beforeEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { SERVICE_ORDER_BILLING_TREATMENTS } from "../shared/service-order-billing-treatment";

const orgId = "20000000-0000-4000-8000-000000000001";
const customerId = "10000000-0000-4000-8000-000000000001";
const context = {
  req: {
    headers: { cookie: "nexo_token=trusted" },
    cookies: { nexo_token: "trusted" },
  },
  res: { cookie: vi.fn(), clearCookie: vi.fn() },
  user: { token: "trusted", validated: true, organizationId: orgId },
} as any;

const customer = {
  id: customerId,
  name: "Ana Souza",
  phone: "5511999999999",
  email: null,
  cpfCnpj: null,
  address: "Rua Um, 10",
  notes: null,
  active: true,
  createdAt: "2026-09-08T10:00:00.000Z",
  updatedAt: "2026-09-08T11:00:00.000Z",
};

const operationalSummary = {
  evaluatedAt: "2026-09-08T12:00:00.000Z",
  portfolio: {
    operationalStatus: "ATENÇÃO",
    totalCustomers: 1,
    normalCustomers: 0,
    attentionCustomers: 1,
    riskCustomers: 0,
    criticalCustomers: 0,
  },
  customers: [
    {
      customerId,
      customerName: "Ana Souza",
      active: true,
      operationalStatus: "ATENÇÃO",
      priority: "P1",
      riskScore: 20,
      riskState: "WARNING",
      riskSignal: "Cobrança vencida",
      interventionReason: "Existe cobrança vencida.",
      recommendedActionLabel: "Revisar cobrança",
      recommendedActionTarget: "FINANCES",
      contributors: ["OVERDUE_CHARGES"],
      breakdown: [
        {
          code: "OVERDUE_CHARGES",
          label: "Cobrança vencida",
          description: "Existe cobrança vencida.",
          points: 20,
          value: 1,
          threshold: 1,
        },
      ],
      factors: { overdueCharges: 1 },
      explanation: ["Existe cobrança vencida."],
      evaluatedAt: "2026-09-08T12:00:00.000Z",
    },
  ],
};

function respond(body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
}

describe("customers output contracts", () => {
  beforeEach(() => vi.restoreAllMocks());

  it.each([
    ["getById", (caller: any) => caller.customers.getById({ id: customerId })],
    [
      "create",
      (caller: any) =>
        caller.customers.create({ name: customer.name, phone: customer.phone }),
    ],
    [
      "update",
      (caller: any) =>
        caller.customers.update({
          id: customerId,
          name: customer.name,
          expectedUpdatedAt: customer.updatedAt,
        }),
    ],
  ])(
    "valida %s, preserva nulls legítimos e remove orgId",
    async (_name, invoke) => {
      respond({ success: true, data: { ...customer, orgId } });

      await expect(invoke(appRouter.createCaller(context))).resolves.toEqual(
        customer
      );
    }
  );

  it("valida list e seu alias nexo.* sobre o envelope paginado real", async () => {
    respond({
      data: [customer],
      meta: { page: 1, limit: 20, total: 1, pages: 1 },
    });
    await expect(
      appRouter.createCaller(context).customers.list()
    ).resolves.toEqual([customer]);

    vi.restoreAllMocks();
    respond({
      data: [customer],
      meta: { page: 1, limit: 20, total: 1, pages: 1 },
    });
    await expect(
      appRouter.createCaller(context).nexo.customers.list()
    ).resolves.toEqual([customer]);
  });

  it("aceita agendamentos antigos, avulsos e vinculados a uma série no workspace", async () => {
    const visit = {
      id: "30000000-0000-4000-8000-000000000001",
      customerId,
      assignedToPersonId: null,
      idempotencyKey: null,
      startsAt: "2026-11-30T12:00:00.000Z",
      endsAt: "2026-11-30T13:00:00.000Z",
      status: "SCHEDULED",
      notes: null,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    };
    const appointments = [
      visit,
      { ...visit, id: "30000000-0000-4000-8000-000000000002", seriesId: null, seriesPosition: null },
      { ...visit, id: "30000000-0000-4000-8000-000000000003",
        seriesId: "40000000-0000-4000-8000-000000000001", seriesPosition: 0 },
    ];
    respond({ success: true, data: {
      customer, appointments: appointments.map(item => ({ ...item, orgId })),
      serviceOrders: [], charges: [], timeline: [], totalSpentCents: 0,
    } });

    await expect(appRouter.createCaller(context).customers.workspace({ id: customerId }))
      .resolves.toMatchObject({ appointments });
  });

  it("fecha o workspace composto e não expõe identidade tenant", async () => {
    const workspace = {
      customer: { ...customer, orgId },
      appointments: [],
      serviceOrders: [],
      charges: [],
      timeline: [],
      totalSpentCents: 0,
    };
    respond({ success: true, data: workspace });
    await expect(
      appRouter.createCaller(context).customers.workspace({ id: customerId })
    ).resolves.toEqual({
      ...workspace,
      customer,
    });
  });

  it("aceita o total gasto pela autoridade financeira, com outras moedas à parte (§30)", async () => {
    const spending = { source: "LEGACY", currency: "BRL", reconciled: true, otherCurrencies: [{ currency: "USD", receivedCents: 7000, refundedCents: 0, netCents: 7000 }] };
    respond({ success: true, data: { customer: { ...customer, orgId }, appointments: [], serviceOrders: [], charges: [], timeline: [], totalSpentCents: 800, spending } });
    await expect(appRouter.createCaller(context).customers.workspace({ id: customerId })).resolves.toMatchObject({ totalSpentCents: 800, spending });
  });

  it("aceita o workspace redigido pela API para quem não lê o Financeiro (§37, G7)", async () => {
    const redacted = { customer: { ...customer, orgId }, appointments: [], serviceOrders: [], charges: [], timeline: [], totalSpentCents: null, financialDataRestricted: true };
    respond({ success: true, data: redacted });
    await expect(appRouter.createCaller(context).customers.workspace({ id: customerId })).resolves.toEqual({ ...redacted, customer });
  });

  it.each([
    ["financialDataRestricted false", { financialDataRestricted: false }],
    ["total gasto textual", { totalSpentCents: "800" }],
  ])("rejeita workspace com %s (§37)", async (_label, extra) => {
    respond({ success: true, data: { customer: { ...customer, orgId }, appointments: [], serviceOrders: [], charges: [], timeline: [], totalSpentCents: 0, ...extra } });
    await expect(appRouter.createCaller(context).customers.workspace({ id: customerId })).rejects.toBeTruthy();
  });

  it("aceita o resumo operacional sem o valor vencido para quem não lê o Financeiro (§37)", async () => {
    const item = operationalSummary.customers[0];
    const redacted = {
      ...operationalSummary,
      financialDataRestricted: true,
      customers: [{ ...item, breakdown: [...item.breakdown, { code: "HIGH_OVERDUE_AMOUNT", label: "Valor", description: "Valor em atraso", points: 25, value: null, threshold: null }], factors: { overdueCharges: 1, overdueAmountCents: null } }],
    };
    respond({ success: true, data: redacted });
    await expect(appRouter.createCaller(context).customers.operationalSummary()).resolves.toEqual(redacted);
  });

  it("aceita cobranças com salesOrderId no workspace (formato real da API desde ECOM-13)", async () => {
    // §29: o schema estrito recusava toda cobrança (a API sempre envia salesOrderId, nulo ou não) e o
    // centro do cliente mostrava "Não foi possível carregar" para qualquer cliente com cobrança.
    const charge = (salesOrderId: string | null) => ({
      id: salesOrderId ? "a1b2c3d4-0000-4000-8000-000000000002" : "a1b2c3d4-0000-4000-8000-000000000001",
      orgId,
      customerId,
      idempotencyKey: null,
      serviceOrderId: null,
      salesOrderId,
      amountCents: 4321,
      currency: "BRL",
      status: "PAID",
      dueDate: "2026-12-01T12:00:00.000Z",
      paidAt: "2026-12-01T12:00:00.000Z",
      canceledAt: null,
      cancellationReason: null,
      canceledByUserId: null,
      notes: null,
      createdAt: "2026-12-01T12:00:00.000Z",
      updatedAt: "2026-12-01T12:00:00.000Z",
    });
    const charges = [charge(null), charge("a1b2c3d4-0000-4000-8000-0000000000aa")];
    respond({
      success: true,
      data: { customer: { ...customer, orgId }, appointments: [], serviceOrders: [], charges, timeline: [], totalSpentCents: 8642 },
    });
    const result = await appRouter.createCaller(context).customers.workspace({ id: customerId });
    expect(result.totalSpentCents).toBe(8642);
    expect(result.charges.map(c => c.salesOrderId)).toEqual([null, "a1b2c3d4-0000-4000-8000-0000000000aa"]);
    expect(JSON.stringify(result)).not.toContain(orgId);
  });

  it.each(SERVICE_ORDER_BILLING_TREATMENTS)(
    "aceita O.S. do workspace com billingTreatment %s sem expô-lo",
    async (treatment) => {
      const serviceOrder = {
        id: "30000000-0000-4000-8000-000000000001",
        customerId,
        idempotencyKey: null,
        appointmentId: null,
        assignedToPersonId: null,
        title: "Manutenção",
        description: null,
        status: "DONE",
        priority: 2,
        scheduledFor: null,
        startedAt: "2026-09-08T10:00:00.000Z",
        finishedAt: "2026-09-08T11:00:00.000Z",
        amountCents: 15000,
        dueDate: null,
        cancellationReason: null,
        outcomeSummary: null,
        createdAt: "2026-09-08T10:00:00.000Z",
        updatedAt: "2026-09-08T11:00:00.000Z",
      };
      const workspace = {
        customer: { ...customer, orgId },
        appointments: [],
        serviceOrders: [{ ...serviceOrder, orgId, billingTreatment: treatment }],
        charges: [],
        timeline: [],
        totalSpentCents: 0,
      };
      respond({ success: true, data: workspace });

      const result = await appRouter
        .createCaller(context)
        .customers.workspace({ id: customerId });

      expect(result).toEqual({
        ...workspace,
        customer,
        serviceOrders: [serviceOrder],
      });
      expect(result.serviceOrders[0]).not.toHaveProperty("billingTreatment");
      expect(result.serviceOrders[0]).not.toHaveProperty("orgId");
    }
  );

  it("rejeita billingTreatment fora do contrato no workspace", async () => {
    respond({
      success: true,
      data: {
        customer,
        appointments: [],
        serviceOrders: [
          {
            id: "30000000-0000-4000-8000-000000000001",
            customerId,
            idempotencyKey: null,
            appointmentId: null,
            assignedToPersonId: null,
            title: "Manutenção",
            description: null,
            status: "DONE",
            priority: 2,
            scheduledFor: null,
            startedAt: null,
            finishedAt: null,
            amountCents: null,
            dueDate: null,
            cancellationReason: null,
            outcomeSummary: null,
            billingTreatment: "FREE",
            createdAt: "2026-09-08T10:00:00.000Z",
            updatedAt: "2026-09-08T11:00:00.000Z",
          },
        ],
        charges: [],
        timeline: [],
        totalSpentCents: 0,
      },
    });
    await expect(
      appRouter.createCaller(context).customers.workspace({ id: customerId })
    ).rejects.toBeTruthy();
  });

  it("rejeita workspace incompatível em HTTP 200", async () => {
    respond({ success: true, data: { customer, appointments: null } });
    await expect(
      appRouter.createCaller(context).customers.workspace({ id: customerId })
    ).rejects.toBeTruthy();
  });

  it("preserva integralmente a decisão operacional oficial e o alias nexo.*", async () => {
    respond({ success: true, data: operationalSummary });
    await expect(
      appRouter.createCaller(context).customers.operationalSummary()
    ).resolves.toEqual(operationalSummary);

    vi.restoreAllMocks();
    respond({ success: true, data: operationalSummary });
    await expect(
      appRouter.createCaller(context).nexo.customers.operationalSummary()
    ).resolves.toEqual(operationalSummary);
  });

  it.each([
    ["campo obrigatório ausente", { ...customer, name: undefined }],
    ["ID inválido", { ...customer, id: "not-a-uuid" }],
    ["timestamp inválido", { ...customer, updatedAt: "hoje" }],
    ["tipo errado", { ...customer, active: "true" }],
    ["campo extra", { ...customer, internalSecret: "não expor" }],
  ])("rejeita customer com %s mesmo em HTTP 200", async (_name, invalid) => {
    respond({ success: true, data: invalid });
    await expect(
      appRouter.createCaller(context).customers.getById({ id: customerId })
    ).rejects.toBeTruthy();
  });

  it.each([
    [
      "status inválido",
      {
        ...operationalSummary,
        portfolio: {
          ...operationalSummary.portfolio,
          operationalStatus: "UNKNOWN",
        },
      },
    ],
    [
      "prioridade inválida",
      {
        ...operationalSummary,
        customers: [{ ...operationalSummary.customers[0], priority: "P9" }],
      },
    ],
    [
      "decisão inválida",
      {
        ...operationalSummary,
        customers: [
          {
            ...operationalSummary.customers[0],
            recommendedActionTarget: "DASHBOARD",
          },
        ],
      },
    ],
    ["timestamp inválido", { ...operationalSummary, evaluatedAt: "agora" }],
    ["payload inesperado", { ...operationalSummary, debug: true }],
    [
      "coleção obrigatória ausente",
      { ...operationalSummary, customers: undefined },
    ],
    [
      "fatos operacionais ausentes",
      {
        ...operationalSummary,
        customers: [
          { ...operationalSummary.customers[0], contributors: undefined },
        ],
      },
    ],
  ])("rejeita operationalSummary com %s", async (_name, invalid) => {
    respond({ success: true, data: invalid });
    await expect(
      appRouter.createCaller(context).customers.operationalSummary()
    ).rejects.toBeTruthy();
  });

  it("preserva recomendação legitimamente indisponível como null", async () => {
    const unavailable = {
      ...operationalSummary,
      customers: [
        {
          ...operationalSummary.customers[0],
          interventionReason: null,
          recommendedActionLabel: null,
          recommendedActionTarget: null,
        },
      ],
    };
    respond({ success: true, data: unavailable });
    await expect(
      appRouter.createCaller(context).customers.operationalSummary()
    ).resolves.toEqual(unavailable);
  });

  it.each([
    ["envelope malformado", { success: true }],
    ["payload nulo", { success: true, data: null }],
  ])("rejeita %s", async (_name, body) => {
    respond(body);
    await expect(
      appRouter.createCaller(context).customers.getById({ id: customerId })
    ).rejects.toBeTruthy();
  });
});

describe("customer optional field updates", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("forwards explicit null to clear email and notes", async () => {
    const fetch = respond(customer);
    await appRouter.createCaller(context).customers.update({ id: customerId, email: null, notes: null, expectedUpdatedAt: customer.updatedAt });
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body).toEqual({ email: null, notes: null, expectedUpdatedAt: customer.updatedAt });
  });

  it("preserves omitted fields in a partial update", async () => {
    const fetch = respond(customer);
    await appRouter.createCaller(context).customers.update({ id: customerId, name: "Nome novo", expectedUpdatedAt: customer.updatedAt });
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body).not.toHaveProperty("email");
    expect(body).not.toHaveProperty("notes");
  });

  it("rejects malformed email without calling the API", async () => {
    const fetch = respond(customer);
    await expect(appRouter.createCaller(context).customers.update({ id: customerId, email: "invalid" })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
});
