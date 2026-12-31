import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import Stripe from "stripe";
import request from "supertest";
import { AuditAdminService } from "../audit/audit-admin.service";
import { AuditService } from "../audit/audit.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { CommercialPolicyService } from "../common/commercial/commercial-policy.service";
import { IdempotencyService } from "../common/idempotency/idempotency.service";
import { TenantOperationsService } from "../common/tenant-ops/tenant-ops.service";
import { FinanceController } from "../finance/finance.controller";
import { FinanceService } from "../finance/finance.service";
import { ManualPaymentsService } from "../finance/manual-payments.service";
import { PAYMENT_LINK_CLOSE_EVENT } from "../finance/order-charges";
import { PaymentRefundsService } from "../finance/payment-refunds.service";
import { OutboxHandlerRegistry } from "../outbox/outbox-handlers";
import { OutboxService } from "../outbox/outbox.service";
import { PaymentsService } from "../payments/payments.service";
import { OperationalStateGuard } from "../people/operational-state.guard";
import { PrismaService } from "../prisma/prisma.service";
import { TimelineService } from "../timeline/timeline.service";
import { CommercialInsightsService } from "./commercial-insights";
import { SalesOrderEditController, SalesOrderEditService } from "./order-edit";
import { OrderClosingController, OrderClosingService } from "./order-closing";
import { SalesIndicatorsService } from "./sales-indicators";
import { SalesMonitorService } from "./sales-monitor";
import { SalesOrdersController, SalesOrdersService } from "./sales-orders";
import { ShippingService } from "./shipping";

/**
 * Comercial · Lote A — os 33 cenários da matriz aprovada (Plano Mestre, seção 27) em PostgreSQL real, pelas rotas.
 * Pedido de exemplo: 10 × R$ 20,00, desconto de R$ 20,00 e frete de R$ 10,00 = R$ 190,00.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.ORDER_CLOSING_TEST_DATABASE_URL === url ? describe : describe.skip)("Order closing with isolated PostgreSQL (Comercial · Lote A)", () => {
  jest.setTimeout(60000);
  const org = uuid(), foreign = uuid(), actor = uuid(), secret = "whsec_local_only";
  let app: any, db: PrismaClient, finance: FinanceService, payments: PaymentsService, registry: OutboxHandlerRegistry;
  let customer: any, other: any, item: any, small: any, kit: any, cable: any, plug: any;
  const messages: string[] = [];
  /** O provedor simulado: guarda as sessões e pode parar de responder. */
  const provider = { sessions: new Map<string, { status: string; url: string }>(), down: false, expired: 0 };

  const http = (method: "get" | "post" | "patch", path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer())[method]("/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const send = async (method: "post" | "patch", path: string, body: object, status = 201, role = "ADMIN", tenant = org) =>
    (await http(method, path, role, tenant).send(body).expect(status)).body;
  const detail = async (id: string) => (await http("get", `commerce/sales-orders/${id}`).expect(200)).body;
  const charge = async (id: string) => (await http("get", `finance/charges/${id}`).expect(200)).body.data;
  const settlement = async (orderId: string, tenant = org) => (await http("get", `finance/charges/order-settlements/${orderId}`, "MANAGER", tenant).expect(200)).body.data;
  const stock = (id: string) => db.inventoryProduct.findUniqueOrThrow({ where: { id }, select: { onHand: true, reservedQuantity: true, damagedQuantity: true } });

  const sell = (extra: object = {}, lines: object[] = [{ productId: item.id, quantity: 10, unitPriceCents: 2000 }]) =>
    send("post", "commerce/sales-orders", { entryKey: "so-" + uuid(), expectedCurrency: "BRL", customerId: customer.id, discountCents: 2000, shippingCents: 1000, lines, ...extra });
  const bill = async (id: string) => (await send("post", `commerce/sales-orders/${id}/charge`, { entryKey: "ch-" + uuid(), dueDate: "2030-01-10" })).charges[0];
  const pay = (chargeId: string, amountCents: number, status = 201) => send("post", `finance/charges/${chargeId}/pay`, { amountCents, method: "PIX", idempotencyKey: "pay-" + uuid() }, status);
  const ship = (order: any, quantity: number, status = 201) => send("post", `commerce/sales-orders/${order.id}/shipments`, { entryKey: "sh-" + uuid(), lines: [{ orderLineId: order.lines[0].id, quantity }] }, status);
  const cancel = (order: any, quantity: number, adjustCharge = false, status = 201, extra: object = {}) =>
    send("post", `commerce/sales-orders/${order.id}/cancellations`, { entryKey: "ca-" + uuid(), reason: "Cliente desistiu", adjustCharge, lines: [{ orderLineId: order.lines[0].id, quantity }], ...extra }, status);
  const giveBack = (order: any, quantity: number, adjustCharge?: boolean, status = 201, extra: object = {}) =>
    send("post", `commerce/sales-orders/${order.id}/returns`, { entryKey: "re-" + uuid(), reason: "Peça trocada", adjustCharge, lines: [{ orderLineId: order.lines[0].id, quantity, condition: "SELLABLE" }], ...extra }, status);
  const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const refund = (paymentId: string, amountCents: number, status = 201, extra: object = {}, role = "ADMIN") =>
    send("post", `finance/payments/${paymentId}/refunds`, { entryKey: "rf-" + uuid(), amountCents, refundedOn: today(), reason: "Devolvido no Pix", ...extra }, status, role);

  /** Um pedido no estado "Antes" da matriz. */
  const start = async ({ shipped = 0, billed = false, paid = [] as number[] }) => {
    const order = await sell();
    const issued = billed || paid.length ? await bill(order.id) : null;
    for (const amount of paid) await pay(issued.id, amount);
    if (shipped) await ship(order, shipped);
    return { ...order, chargeId: issued?.id as string };
  };
  type Row = { net: number; received?: number; refunded?: number; toCharge: number; toReturn: number; charge?: [string, number] | null; status?: string };
  const expectMoney = async (id: string, row: Row) => {
    const order = await detail(id);
    expect(order.money).toMatchObject({ originalCents: order.totalCents, netCents: row.net, toChargeCents: row.toCharge, toReturnCents: row.toReturn });
    if (row.received !== undefined) expect(order.money.receivedCents).toBe(row.received);
    if (row.refunded !== undefined) expect(order.money.refundedCents).toBe(row.refunded);
    expect(order.money.toChargeCents * order.money.toReturnCents).toBe(0);
    if (row.charge !== undefined) expect(row.charge && order.charges[0] ? [order.charges[0].status, order.charges[0].amountCents] : order.charges[0] ?? null).toEqual(row.charge);
    if (row.status) expect(order.status).toBe(row.status);
    return order;
  };

  // ---------- Stripe ----------
  const link = async (chargeId: string, amount: number) =>
    (await payments.createCheckoutSession({ orgId: org, chargeId, customerId: customer.id, amount, description: "Pedido", successUrl: "https://example.test/ok", cancelUrl: "https://example.test/no", actorUserId: actor })).sessionId;
  const event = (type: string, object: object) => {
    const payload = JSON.stringify({ id: "evt_" + uuid(), object: "event", type, data: { object } });
    return payments.handleWebhook(Buffer.from(payload), Stripe.webhooks.generateTestHeaderString({ payload, secret }));
  };
  const paidLink = (sessionId: string, chargeId: string, amount: number, intent = "pi_" + sessionId, currency = "brl") => {
    provider.sessions.get(sessionId)!.status = "complete";
    return event("checkout.session.completed", { id: sessionId, mode: "payment", payment_status: "paid", amount_total: amount, currency, payment_intent: intent, metadata: { orgId: org, chargeId } });
  };
  /** Entrega à fila interna os pedidos de encerramento, como o OutboxWorker; o que falha fica para a próxima. */
  const drain = async () => {
    const pending = await db.operationalOutboxEvent.findMany({ where: { orgId: org, eventType: PAYMENT_LINK_CLOSE_EVENT, processedAt: null } });
    let failed = 0;
    for (const entry of pending) {
      try {
        await registry.get(PAYMENT_LINK_CLOSE_EVENT)!(entry);
        await db.operationalOutboxEvent.update({ where: { id: entry.id }, data: { processedAt: new Date() } });
      } catch { failed += 1; }
    }
    return failed;
  };
  const linkStatus = async (sessionId: string) => (await db.chargePaymentLink.findUniqueOrThrow({ where: { providerSessionId: sessionId } })).status;

  beforeAll(async () => {
    process.env.COMMERCIAL_CLOSING_WRITES_ENABLED = "true";
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [
      { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
      { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
    ] });
    await db.user.create({ data: { id: actor, orgId: org, email: actor + "@example.test", role: "ADMIN", active: true } });
    await db.person.create({ data: { orgId: org, userId: actor, name: "Marina", role: "ADMIN" } });
    customer = await db.customer.create({ data: { orgId: org, name: "Cliente fictício", phone: "11999990001" } });
    other = await db.customer.create({ data: { orgId: foreign, name: "Cliente de outra empresa", phone: "11999990002" } });
    const make = (sku: string, saleCents: number) => db.inventoryProduct.create({ data: { orgId: org, sku, name: sku, onHand: 100000, saleCents, costCents: 500, currency: "BRL" } });
    [item, small, cable, plug] = [await make("PECA", 2000), await make("MIUDO", 333), await make("CABO", 1000), await make("PLUGUE", 500)];
    kit = await db.inventoryProduct.create({ data: {
      orgId: org, sku: "KIT", name: "Kit", kind: "KIT", saleCents: 3000, currency: "BRL",
      kitComponents: { create: [{ componentId: cable.id, quantity: 2 }, { componentId: plug.id, quantity: 1 }] },
    } });
    const context = { requestId: null, correlationId: null, userId: null, orgId: null } as any, metrics = { increment: () => undefined } as any;
    const timeline = new TimelineService(db as any, context, { dispatchTimelineEvent: async () => undefined } as any);
    const outbox = new OutboxService(context);
    finance = new FinanceService(
      db as any, { enqueueMessage: async (message: any) => { messages.push(`${message.messageType}:${message.entityId}`); return { created: true, message: { id: uuid() } }; } } as any,
      timeline, { track: async () => undefined } as any, context, new IdempotencyService(db as any, context, metrics), metrics, new AuditService(db as any), outbox,
    );
    registry = new OutboxHandlerRegistry();
    const refunds = new PaymentRefundsService(db as any, timeline);
    payments = new PaymentsService(
      { get: (key: string) => (key === "STRIPE_SECRET_KEY" ? "sk_test_local" : key === "STRIPE_WEBHOOK_SECRET" ? secret : "test") } as any,
      db as any, finance, refunds, undefined, outbox, registry,
    );
    payments.onModuleInit();
    Object.assign((payments as any).stripe.checkout.sessions, {
      create: async () => {
        if (provider.down) throw new Error("provedor fora do ar");
        const id = "cs_" + uuid();
        provider.sessions.set(id, { status: "open", url: "https://pay.test/" + id });
        return { id, url: provider.sessions.get(id)!.url, expires_at: Math.floor(Date.now() / 1000) + 86400 };
      },
      expire: async (id: string) => {
        if (provider.down) throw new Error("provedor fora do ar");
        const session = provider.sessions.get(id)!;
        if (session.status !== "open") throw new Error("Only Checkout Sessions with a status in [open] can be expired.");
        session.status = "expired"; provider.expired += 1;
      },
      retrieve: async (id: string) => {
        if (provider.down) throw new Error("provedor fora do ar");
        return provider.sessions.get(id)!;
      },
    });
    const module = await Test.createTestingModule({
      controllers: [SalesOrdersController, OrderClosingController, SalesOrderEditController, FinanceController],
      providers: [
        SalesOrdersService, OrderClosingService, SalesOrderEditService,
        { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: finance }, { provide: PaymentRefundsService, useValue: refunds },
        { provide: ManualPaymentsService, useValue: { pay: (orgId: string, actorUserId: string, chargeId: string, body: any) => finance.payCharge({ orgId, chargeId, actorUserId, ...body }) } },
        { provide: TenantOperationsService, useValue: {} }, { provide: CommercialPolicyService, useValue: {} },
      ],
    })
      .overrideGuard(OperationalStateGuard).useValue({ canActivate: () => true })
      .overrideGuard(JwtAuthGuard).useValue({
        canActivate: (ctx: any) => {
          const req = ctx.switchToHttp().getRequest();
          if (!req.headers["x-test-actor"]) throw new UnauthorizedException();
          req.user = { sub: req.headers["x-test-actor"], orgId: req.headers["x-test-org"], role: req.headers["x-test-role"] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(async () => {
    delete process.env.COMMERCIAL_CLOSING_WRITES_ENABLED;
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    await db.auditEvent.deleteMany({ where });
    await db.operationalOutboxEvent.deleteMany({ where });
    await db.timelineEvent.deleteMany({ where });
    await db.idempotencyRecord.deleteMany({ where });
    await db.financialReceiptEntry.deleteMany({ where });
    await db.posPayment.deleteMany({ where });
    await db.chargePaymentLink.deleteMany({ where });
    await db.paymentRefund.deleteMany({ where });
    await db.payment.deleteMany({ where });
    await db.charge.deleteMany({ where });
    await db.stockMovement.deleteMany({ where });
    await db.salesReturnLine.deleteMany({ where });
    await db.salesReturn.deleteMany({ where });
    await db.salesOrderCancellationLine.deleteMany({ where });
    await db.salesOrderCancellation.deleteMany({ where });
    await db.stockReservation.deleteMany({ where });
    await db.shipmentLine.deleteMany({ where });
    await db.shipment.deleteMany({ where });
    await db.salesOrderLine.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.cashRegisterSession.deleteMany({ where });
    await db.kitCompositionRevisionComponent.deleteMany({ where });
    await db.kitCompositionRevision.deleteMany({ where });
    await db.inventoryKitComponent.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.person.deleteMany({ where });
    await db.user.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  const CANCEL_ALL = { cancel: 10 }, CANCEL_PART = { cancel: 4 }, RETURN_PART = { back: 3 }, RETURN_ALL = { back: 10 };
  const O = 19000, open = (cents: number): [string, number] => ["PENDING", cents], settled = (cents: number): [string, number] => ["PAID", cents];
  const matrix: Array<[number, Parameters<typeof start>[0], { cancel?: number; back?: number }, Row]> = [
    [1, {}, CANCEL_ALL, { net: 0, charge: null, toCharge: 0, toReturn: 0, status: "CANCELED" }],
    [2, { billed: true }, CANCEL_ALL, { net: 0, charge: ["CANCELED", O], toCharge: 0, toReturn: 0, status: "CANCELED" }],
    [3, { paid: [7000] }, CANCEL_ALL, { net: 0, charge: settled(7000), toCharge: 0, toReturn: 7000, status: "CANCELED" }],
    [4, { paid: [O] }, CANCEL_ALL, { net: 0, charge: settled(O), toCharge: 0, toReturn: O, status: "CANCELED" }],
    [5, { billed: true }, CANCEL_PART, { net: 11800, charge: open(11800), toCharge: 11800, toReturn: 0, status: "OPEN" }],
    [6, { paid: [O] }, CANCEL_PART, { net: 11800, charge: settled(O), toCharge: 0, toReturn: 7200, status: "OPEN" }],
    [7, { shipped: 6 }, CANCEL_PART, { net: 11800, charge: null, toCharge: 11800, toReturn: 0, status: "FULFILLED" }],
    [8, { shipped: 6, billed: true }, CANCEL_PART, { net: 11800, charge: open(11800), toCharge: 11800, toReturn: 0, status: "FULFILLED" }],
    [9, { shipped: 6, paid: [7000] }, CANCEL_PART, { net: 11800, charge: open(11800), toCharge: 4800, toReturn: 0, status: "FULFILLED" }],
    [10, { shipped: 6, paid: [15000] }, CANCEL_PART, { net: 11800, charge: settled(15000), toCharge: 0, toReturn: 3200, status: "FULFILLED" }],
    [11, { shipped: 6, paid: [O] }, CANCEL_PART, { net: 11800, charge: settled(O), toCharge: 0, toReturn: 7200, status: "FULFILLED" }],
    [12, { shipped: 10 }, RETURN_PART, { net: 13600, charge: null, toCharge: 13600, toReturn: 0 }],
    [13, { shipped: 10, billed: true }, RETURN_PART, { net: 13600, charge: open(13600), toCharge: 13600, toReturn: 0 }],
    [14, { shipped: 10, paid: [7000] }, RETURN_PART, { net: 13600, charge: open(13600), toCharge: 6600, toReturn: 0 }],
    [15, { shipped: 10, paid: [15000] }, RETURN_PART, { net: 13600, charge: settled(15000), toCharge: 0, toReturn: 1400 }],
    [16, { shipped: 10, paid: [O] }, RETURN_PART, { net: 13600, charge: settled(O), toCharge: 0, toReturn: 5400 }],
    [17, { shipped: 10, billed: true }, RETURN_ALL, { net: 1000, charge: open(1000), toCharge: 1000, toReturn: 0 }],
    [18, { shipped: 10, paid: [O] }, RETURN_ALL, { net: 1000, charge: settled(O), toCharge: 0, toReturn: 18000 }],
  ];
  it.each(matrix)("cenário %i: com ajuste na mesma confirmação", async (_n, before, action, row) => {
    const reserved = (await stock(item.id)).reservedQuantity;
    const order = await start(before);
    const lines = [{ orderLineId: order.lines[0].id, quantity: action.cancel ?? action.back! }];
    const preview = await send("post", `commerce/sales-orders/${order.id}/closing-preview`, { action: action.cancel ? "CANCEL" : "RETURN", lines });
    const extra = preview.after.charge?.suspended ? { expectedChargeCents: preview.after.charge.correctCents } : {};
    await (action.cancel ? cancel(order, action.cancel, true, 201, extra) : giveBack(order, action.back!, true, 201, extra));
    const after = await expectMoney(order.id, row);
    // A prévia mostrou o que aconteceu.
    expect(preview.after).toMatchObject({ netCents: after.money.netCents, toChargeCents: after.money.toChargeCents, toReturnCents: after.money.toReturnCents });
    expect(after.money.charge?.suspended ?? false).toBe(false);
    if (row.toCharge && !row.charge) expect((await bill(order.id)).amountCents).toBe(row.toCharge);
    // Só continua reservado o que ainda vai ser enviado.
    expect((await stock(item.id)).reservedQuantity - reserved).toBe(after.status === "OPEN" ? 10 - (before.shipped ?? 0) - (action.cancel ?? 0) : 0);
  });

  it("cenário 19: devolve o enviado e cancela o restante; o frete fica porque houve envio", async () => {
    const order = await start({ shipped: 6, paid: [O] });
    await giveBack(order, 6, true);
    await cancel(order, 4, true);
    await expectMoney(order.id, { net: 1000, charge: settled(O), toCharge: 0, toReturn: 18000, status: "FULFILLED" });
  });

  it("sem ajuste, a cobrança fica suspensa até alguém confirmar o valor (cenários 5 e 13)", async () => {
    const order = await start({ shipped: 10, billed: true });
    await giveBack(order, 3); // a Web anterior não informa a escolha
    const held = await expectMoney(order.id, { net: 13600, charge: open(O), toCharge: 13600, toReturn: 0 });
    expect(held.money.charge).toMatchObject({ suspended: true, correctCents: 13600 });
    const waiting = async () => (await http("get", "finance/charges/suspended", "MANAGER").expect(200)).body.data.find((entry: any) => entry.chargeId === order.chargeId);
    expect(await waiting()).toEqual({ chargeId: order.chargeId, orderId: order.id, amountCents: O, correctCents: 13600, currency: "BRL" });
    // Sem recebimento manual, lembrete, link ou aumento de valor.
    expect((await pay(order.chargeId, 1000, 400)).code).toBe("CHARGE_SUSPENDED");
    messages.length = 0;
    await http("post", `finance/charges/${order.chargeId}/remind`).expect(400);
    expect(await finance.sendPaymentReminderWhatsApp(order.chargeId, org)).toEqual({ status: "skipped", reason: "charge_suspended" });
    await finance.sendChargeWhatsApp(order.chargeId);
    expect(messages).toEqual([]);
    await expect(link(order.chargeId, O)).rejects.toMatchObject({ response: { code: "CHARGE_SUSPENDED" } });
    const current = await charge(order.chargeId);
    await send("patch", `finance/charges/${order.chargeId}`, { amountCents: 15000, expectedUpdatedAt: current.updatedAt }, 400);
    // O ajuste confere o valor que a pessoa viu, e repetir não muda nada.
    const stale = await send("post", `finance/charges/${order.chargeId}/reconcile`, { expectedChargeCents: 14000 }, 409);
    expect(stale).toMatchObject({ code: "CHARGE_VALUE_CHANGED", details: { correctCents: 13600 } });
    for (const _ of [1, 2]) await send("post", `finance/charges/${order.chargeId}/reconcile`, { expectedChargeCents: 13600 }, 201, "MANAGER");
    // Em Pedidos é o mesmo ajuste, e só para a cobrança daquele pedido.
    const fromSales = `charges/${order.chargeId}/reconcile`;
    expect((await send("post", `commerce/sales-orders/${order.id}/${fromSales}`, { expectedChargeCents: 13600 })).money.charge).toMatchObject({ suspended: false, amountCents: 13600 });
    await send("post", `commerce/sales-orders/${(await start({})).id}/${fromSales}`, { expectedChargeCents: 13600 }, 404);
    await expectMoney(order.id, { net: 13600, charge: open(13600), toCharge: 13600, toReturn: 0 });
    expect(await waiting()).toBeUndefined();
    expect(await db.auditEvent.count({ where: { orgId: org, action: "CHARGE_ADJUSTED", entityId: order.chargeId } })).toBe(1);
    expect(messages).toEqual([]); // ajustar não avisa o cliente
    await pay(order.chargeId, 13600);
    await expectMoney(order.id, { net: 13600, received: 13600, charge: settled(13600), toCharge: 0, toReturn: 0 });
  });

  it("cenário 20: três devoluções e reembolsos parciais", async () => {
    const order = await start({ shipped: 10, paid: [O] });
    const [{ id: payment }] = (await settlement(order.id)).payments;
    const step = (net: number, refunded: number, toReturn: number) => expectMoney(order.id, { net, received: O, refunded, toCharge: 0, toReturn });
    await giveBack(order, 3); await step(13600, 0, 5400);
    await refund(payment, 5400); await step(13600, 5400, 0);
    await giveBack(order, 2); await step(10000, 5400, 3600);
    await refund(payment, 2000); await refund(payment, 1600); await step(10000, 9000, 0);
    await giveBack(order, 5); await step(1000, 9000, 9000);
    await refund(payment, 9000); await step(1000, 18000, 0);
    await refund(payment, 1, 400);
  });

  it("cenário 21: cancela, envia, devolve e cancela o resto com a cobrança aberta", async () => {
    const order = await start({ billed: true });
    const step = (net: number, received = 0, toCharge = net) => expectMoney(order.id, { net, received, refunded: 0, toCharge, toReturn: 0 });
    await cancel(order, 2, true); await step(15400);
    await ship(order, 5); await giveBack(order, 1, true); await step(13600);
    await cancel(order, 3, true); await step(8200);
    await pay(order.chargeId, 8200); await step(8200, 8200, 0);
  });

  it("cenário 22: dois pagamentos, cancelamento e devolução, cada reembolso no seu pagamento", async () => {
    const order = await start({ shipped: 6, paid: [10000, 5000] });
    const [first, second] = [...(await settlement(order.id)).payments].sort((a: any, b: any) => b.amountCents - a.amountCents);
    const step = (net: number, refunded: number, toReturn: number) => expectMoney(order.id, { net, received: 15000, refunded, toCharge: 0, toReturn });
    await cancel(order, 4, true); await step(11800, 0, 3200);
    await refund(first.id, 3200); await step(11800, 3200, 0);
    await giveBack(order, 2, true); await step(8200, 3200, 3600);
    await refund(second.id, 3600); await step(8200, 6800, 0);
  });

  it("cenário 23: desfaz um reembolso com motivo e registra de novo em partes", async () => {
    const order = await start({ shipped: 10, paid: [O] });
    const [{ id: payment }] = (await settlement(order.id)).payments;
    await giveBack(order, 3);
    const saved = (await refund(payment, 5400, 201, {}, "MANAGER")).data.payments[0].refunds[0];
    expect(saved).toMatchObject({ source: "MANUAL", reason: "Devolvido no Pix", author: "Marina", reversedAt: null });
    await send("post", `finance/payments/refunds/${saved.id}/reverse`, { reason: " " }, 400);
    for (const _ of [1, 2]) await send("post", `finance/payments/refunds/${saved.id}/reverse`, { reason: "Lançado no pedido errado" });
    const undone = (await settlement(order.id)).payments[0].refunds[0];
    expect(undone).toMatchObject({ id: saved.id, reversalReason: "Lançado no pedido errado", reversedBy: "Marina" });
    expect(undone.reversedAt).not.toBeNull();
    await expectMoney(order.id, { net: 13600, received: O, refunded: 0, toCharge: 0, toReturn: 5400 });
    await refund(payment, 5000); await refund(payment, 400);
    await expectMoney(order.id, { net: 13600, received: O, refunded: 5400, toCharge: 0, toReturn: 0 });
    // O razão guarda os quatro lançamentos e fecha no líquido.
    const ledger = await db.financialReceiptEntry.findMany({ where: { orgId: org, chargeId: order.chargeId }, orderBy: { amountCents: "asc" } });
    expect(ledger.map((entry) => [entry.kind, entry.amountCents])).toEqual([["REFUND", 400], ["REFUND", 5000], ["REFUND", 5400], ["REFUND_REVERSAL", 5400], ["RECEIPT", O]].sort((a, b) => (a[1] as number) - (b[1] as number)));
  });

  it("cenário 24: o link antigo pago depois da devolução entra uma vez, pelo valor real", async () => {
    const order = await start({ shipped: 10, billed: true });
    const session = await link(order.chargeId, O);
    await giveBack(order, 3, true);
    // O cliente pagou antes de o provedor encerrar.
    await paidLink(session, order.chargeId, O);
    await paidLink(session, order.chargeId, O); // aviso repetido
    await event("charge.succeeded", { id: "ch_x", paid: true, captured: true, amount_captured: O, currency: "brl", payment_intent: "pi_" + session, metadata: { orgId: org, chargeId: order.chargeId } });
    await expectMoney(order.id, { net: 13600, received: O, refunded: 0, toCharge: 0, toReturn: 5400, charge: settled(13600) });
    expect(await db.payment.count({ where: { chargeId: order.chargeId } })).toBe(1);
    expect(await drain()).toBe(0);
    expect(await linkStatus(session)).toBe("PAID");
    // Reembolso manual de pagamento do Stripe: recusado (cenário 30).
    const [payment] = (await settlement(order.id)).payments;
    expect(payment.refundableCents).toBe(0);
    expect((await refund(payment.id, 5400, 400)).code).toBe("REFUND_AT_PROVIDER");
  });

  it("cenário 25: o link da cobrança cancelada é pago e a segunda cobrança não cobra de novo", async () => {
    const order = await start({ billed: true });
    const session = await link(order.chargeId, O);
    const current = await charge(order.chargeId);
    await send("post", `finance/charges/${order.chargeId}/cancel`, { cancellationReason: "Refazer", expectedUpdatedAt: current.updatedAt });
    expect(await linkStatus(session)).toBe("CLOSING");
    const second = await bill(order.id);
    const secondLink = await link(second.id, O);
    messages.length = 0;
    await paidLink(session, order.chargeId, O);
    expect(messages).toEqual([]); // sem recibo de uma cobrança que não existe mais
    expect((await db.charge.findUniqueOrThrow({ where: { id: order.chargeId } })).status).toBe("CANCELED"); // não reabre
    const held = await expectMoney(order.id, { net: O, received: O, refunded: 0, toCharge: 0, toReturn: 0 });
    expect(held.money.charge).toMatchObject({ id: second.id, suspended: true, correctCents: 0 });
    expect(await linkStatus(secondLink)).toBe("CLOSING"); // o link da segunda cai sozinho
    await send("post", `finance/charges/${second.id}/reconcile`, { expectedChargeCents: 0 });
    await expectMoney(order.id, { net: O, received: O, toCharge: 0, toReturn: 0, charge: ["CANCELED", O] });
    await send("post", `commerce/sales-orders/${order.id}/charge`, { entryKey: "ch-" + uuid(), dueDate: "2030-01-10" }, 400);
  });

  it("cenário 26: pago no Pix e também pelo link", async () => {
    const order = await start({ billed: true });
    const session = await link(order.chargeId, O);
    await pay(order.chargeId, O);
    expect(await linkStatus(session)).toBe("CLOSING");
    await paidLink(session, order.chargeId, O);
    await expectMoney(order.id, { net: O, received: 38000, refunded: 0, toCharge: 0, toReturn: O });
    // O Pix devolve o que couber nele; o resto do saldo só existe no pagamento do provedor.
    const pix = (await settlement(order.id)).payments.find((payment: any) => payment.method === "PIX");
    expect(pix.refundableCents).toBe(O);
    await refund(pix.id, O);
    await expectMoney(order.id, { net: O, received: 38000, refunded: O, toCharge: 0, toReturn: 0 });
  });

  it("cenário 27: pedido cancelado e link antigo pago", async () => {
    const order = await start({ billed: true });
    const session = await link(order.chargeId, O);
    await send("post", `commerce/sales-orders/${order.id}/cancel`, { reason: "Desistiu", adjustCharge: true });
    await paidLink(session, order.chargeId, O);
    await expectMoney(order.id, { net: 0, received: O, refunded: 0, toCharge: 0, toReturn: O, status: "CANCELED", charge: ["CANCELED", O] });
  });

  it("cenário 28: reembolso feito no Stripe antes da devolução aparece a conferir", async () => {
    const order = await start({ billed: true });
    const session = await link(order.chargeId, O);
    await paidLink(session, order.chargeId, O);
    await ship(order, 10);
    const refunds = new PaymentRefundsService(db as any, new TimelineService(db as any, {} as any, { dispatchTimelineEvent: async () => undefined } as any));
    const base = { orgId: org, chargeId: order.chargeId, paymentIntentId: "pi_" + session, providerRefundId: "re_" + uuid(), providerEventId: "evt" };
    await refunds.record({ ...base, amountCents: 5400, currency: "brl", refundedAt: new Date() });
    expect((await detail(order.id)).money).toMatchObject({ netCents: O, toReturnCents: 0, toChargeCents: 0, refundToCheckCents: 5400 });
    await giveBack(order, 3);
    expect((await expectMoney(order.id, { net: 13600, received: O, refunded: 5400, toCharge: 0, toReturn: 0 })).money.refundToCheckCents).toBe(0);
  });

  it("cenário 29: reembolso acima do limite ou fora do intervalo é recusado e mostra o limite", async () => {
    const order = await start({ shipped: 10, paid: [O] });
    const [{ id: payment }] = (await settlement(order.id)).payments;
    expect((await refund(payment, 1, 400)).details).toEqual({ limitCents: 0 });
    await giveBack(order, 3);
    const above = await refund(payment, 5401, 400);
    expect(above).toMatchObject({ code: "REFUND_ABOVE_LIMIT", details: { limitCents: 5400 } });
    expect(above.message).toContain("54,00");
    for (const refundedOn of ["2020-01-01", "2099-01-01", "2026-02-31"]) await refund(payment, 100, 400, { refundedOn });
    expect(await db.paymentRefund.count({ where: { paymentId: payment } })).toBe(0);
  });

  it("cenário 31: vendável e avariado juntos não passam do que pode voltar", async () => {
    const order = await start({ shipped: 6 });
    const before = await stock(item.id);
    const line = order.lines[0].id;
    const lines = (sellable: number, damaged: number) => ({ lines: [{ orderLineId: line, quantity: sellable, condition: "SELLABLE" }, { orderLineId: line, quantity: damaged, condition: "DAMAGED" }] });
    await giveBack(order, 0, undefined, 409, lines(4, 3));
    const after = await giveBack(order, 0, undefined, 201, lines(1, 2));
    expect(after.returns[0]).toMatchObject({ creditCents: 5400, author: "Marina" });
    expect(await stock(item.id)).toEqual({ ...before, onHand: before.onHand + 1, damagedQuantity: before.damagedQuantity + 2 });
  });

  it("cenário 32: informa o cliente depois, uma única vez, e gera a cobrança", async () => {
    const order = await sell({ customerId: undefined });
    await ship(order, 10);
    const path = `commerce/sales-orders/${order.id}/customer`;
    await send("post", `commerce/sales-orders/${order.id}/charge`, { entryKey: "ch-" + uuid(), dueDate: "2030-01-10" }, 400);
    await send("patch", path, { customerId: other.id, expectedVersion: order.version }, 404);
    await send("patch", path, { customerId: customer.id, expectedVersion: order.version + 1 }, 409);
    for (const _ of [1, 2]) expect((await send("patch", path, { customerId: customer.id, expectedVersion: order.version }, 200)).customer.id).toBe(customer.id);
    const second = await db.customer.create({ data: { orgId: org, name: "Outro cliente", phone: "11999990003" } });
    await send("patch", path, { customerId: second.id, expectedVersion: order.version + 1 }, 409);
    expect((await bill(order.id)).amountCents).toBe(O);
  });

  it("cenário 33: venda do PDV fica fora de todas as operações novas", async () => {
    // Em outra empresa, para não entrar na conferência do fim.
    const product = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "BALCAO", name: "Balcão", onHand: 10, saleCents: 2000, currency: "BRL" } });
    const register = await db.cashRegisterSession.create({ data: { orgId: foreign, operatorUserId: actor, currency: "BRL", openingCashCents: 0, openEntryKey: "cx-" + uuid() } });
    const sale: any = await new SalesOrdersService(db as any, finance).create(
      foreign, actor, { entryKey: "pos-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: product.id, quantity: 2 }] } as any,
      { cashSessionId: register.id, settle: async (tx, created) => { await tx.posPayment.create({ data: { orgId: foreign, sessionId: register.id, salesOrderId: created.id, method: "PIX", amountCents: created.totalCents } }); } },
    );
    const read = async () => (await http("get", `commerce/sales-orders/${sale.id}`, "ADMIN", foreign).expect(200)).body;
    const before = await read();
    expect(before.money).toBeNull();
    const path = `commerce/sales-orders/${sale.id}`, lines = [{ orderLineId: sale.lines[0].id, quantity: 1 }];
    await send("post", `${path}/cancellations`, { entryKey: "ca-" + uuid(), reason: "Balcão", adjustCharge: false, lines }, 409, "ADMIN", foreign);
    await send("post", `${path}/returns`, { entryKey: "re-" + uuid(), reason: "Balcão", lines: [{ ...lines[0], condition: "SELLABLE" }] }, 409, "ADMIN", foreign);
    await send("post", `${path}/closing-preview`, { action: "RETURN", lines }, 404, "ADMIN", foreign);
    await send("patch", `${path}/customer`, { customerId: other.id, expectedVersion: 0 }, 404, "ADMIN", foreign);
    expect(await read()).toEqual(before);
  });

  it("o cancelamento do pedido inteiro só mexe na cobrança com a escolha de quem cancela", async () => {
    const order = await start({ billed: true });
    const path = `commerce/sales-orders/${order.id}/cancel`;
    // A Web anterior não informa: a orientação continua a mesma, e nada muda.
    expect((await send("post", path, { reason: "Desistiu" }, 409)).message).toContain("Cancele a cobrança do pedido no Financeiro");
    await send("post", path, { reason: "Desistiu", adjustCharge: true, expectedChargeCents: 5000 }, 409);
    await expectMoney(order.id, { net: O, toCharge: O, toReturn: 0, status: "OPEN", charge: open(O) });
    for (const _ of [1, 2]) await send("post", path, { reason: "Desistiu", adjustCharge: false });
    const held = await expectMoney(order.id, { net: 0, toCharge: 0, toReturn: 0, status: "CANCELED", charge: open(O) });
    expect(held.money.charge.suspended).toBe(true);
    expect(held.cancellations).toEqual([expect.objectContaining({ reason: "Desistiu", valueCents: 18000, author: "Marina" })]);
  });

  it("frete, centavos quebrados e kits: a última unidade leva o resto e a reserva volta por componente", async () => {
    // 3 × R$ 3,33 com R$ 1,00 de desconto: 8,99 divididos em três não fecham.
    const cents = await sell({ discountCents: 100, shippingCents: 500 }, [{ productId: small.id, quantity: 3, unitPriceCents: 333 }]);
    for (const net of [1100, 800]) { await cancel(cents, 1); await expectMoney(cents.id, { net, toCharge: net, toReturn: 0, status: "OPEN" }); }
    await cancel(cents, 1); // nada saiu: o frete sai junto
    const done = await expectMoney(cents.id, { net: 0, toCharge: 0, toReturn: 0, status: "CANCELED" });
    expect(done.cancellations.reduce((sum: number, entry: any) => sum + entry.valueCents, 0)).toBe(899);

    const [cables, plugs] = [await stock(cable.id), await stock(plug.id)];
    const kits = await sell({}, [{ productId: kit.id, quantity: 5, unitPriceCents: 3000 }]);
    await ship(kits, 2);
    await cancel(kits, 2);
    expect((await stock(cable.id)).reservedQuantity - cables.reservedQuantity).toBe(2);
    expect((await stock(plug.id)).reservedQuantity - plugs.reservedQuantity).toBe(1);
    await ship(kits, 2, 409); // só falta um
    await cancel(kits, 1);
    expect(await detail(kits.id)).toMatchObject({ status: "FULFILLED", lines: [{ shippedQuantity: 2, canceledQuantity: 3, pendingQuantity: 0 }] });
    expect((await stock(cable.id)).reservedQuantity).toBe(cables.reservedQuantity);
    expect((await stock(cable.id)).onHand).toBe(cables.onHand - 4);
  });

  it("pedido com itens cancelados não é mais editado, e a separação mostra só o que vale", async () => {
    const order = await start({});
    await cancel(order, 4);
    const plan = await send("post", `commerce/sales-orders/${order.id}/edit/preview`, { expectedVersion: order.version, lines: [{ productId: item.id, quantity: 8 }] });
    expect(plan.blockers.join(" ")).toContain("itens cancelados");
    const shipping = new ShippingService(db as any);
    expect((await shipping.order(org, order.id)).order!.lines[0]).toMatchObject({ quantity: 6, shippedQuantity: 0, pending: 6 });
    await ship(order, 7, 409);
    await ship(order, 6);
    expect(await detail(order.id)).toMatchObject({ status: "FULFILLED" });
    expect((await shipping.order(org, order.id)).order).toBeNull();
  });

  describe("links do Stripe", () => {
    it("um só aberto por cobrança; a divergência derruba o link antes do ajuste", async () => {
      const order = await start({ shipped: 10, billed: true });
      const first = await link(order.chargeId, O);
      const second = await link(order.chargeId, O);
      expect([await linkStatus(first), await linkStatus(second)]).toEqual(["CLOSED", "OPEN"]);
      expect(provider.sessions.get(first)!.status).toBe("expired");
      await giveBack(order, 3); // sem ajustar
      expect(await linkStatus(second)).toBe("CLOSING");
      expect(await drain()).toBe(0);
      expect([await linkStatus(second), provider.sessions.get(second)!.status]).toEqual(["CLOSED", "expired"]);
      const actions = (await db.auditEvent.findMany({ where: { orgId: org, entityId: order.chargeId }, orderBy: { createdAt: "asc" } })).map((entry) => entry.action);
      expect(actions).toEqual(["PAYMENT_LINK_ISSUED", "PAYMENT_LINK_CLOSED", "PAYMENT_LINK_ISSUED", "PAYMENT_LINK_CLOSED"]);
    });

    it("provedor fora do ar: a cobrança segue protegida, não sai link novo e a fila tenta de novo", async () => {
      const order = await start({ shipped: 10, billed: true });
      const session = await link(order.chargeId, O);
      provider.down = true;
      await giveBack(order, 3, true); // o ajuste não depende do provedor
      expect(await drain()).toBe(1);
      expect(await linkStatus(session)).toBe("CLOSING");
      await expect(link(order.chargeId, 13600)).rejects.toMatchObject({ response: { code: "PAYMENT_LINK_STILL_OPEN" } });
      expect(await db.chargePaymentLink.count({ where: { chargeId: order.chargeId } })).toBe(1);
      provider.down = false;
      expect(await drain()).toBe(0);
      expect(await linkStatus(session)).toBe("CLOSED");
      expect(await linkStatus(await link(order.chargeId, 13600))).toBe("OPEN");
    });

    it("link que não encerrou e foi pago: o dinheiro entra uma vez e o excesso é saldo a devolver", async () => {
      const order = await start({ shipped: 10, billed: true });
      const session = await link(order.chargeId, O);
      provider.down = true;
      await giveBack(order, 3); // suspensa, sem ajuste
      expect(await drain()).toBe(1);
      provider.down = false;
      await paidLink(session, order.chargeId, O);
      expect(await drain()).toBe(0); // o provedor responde que já terminou, pago
      expect(await linkStatus(session)).toBe("PAID");
      const paid = await expectMoney(order.id, { net: 13600, received: O, toCharge: 0, toReturn: 5400, charge: settled(O) });
      expect(paid.money.charge.suspended).toBe(false);
    });

    it("link vencido libera um novo mesmo sem resposta do provedor", async () => {
      const order = await start({ billed: true });
      const session = await link(order.chargeId, O);
      await db.chargePaymentLink.update({ where: { providerSessionId: session }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const original = provider.expired;
      await link(order.chargeId, O);
      expect([await linkStatus(session), provider.expired]).toEqual(["CLOSED", original]);
    });

    it("aviso do provedor de link vencido encerra o registro", async () => {
      const order = await start({ billed: true });
      const session = await link(order.chargeId, O);
      provider.sessions.get(session)!.status = "expired";
      await event("checkout.session.expired", { id: session, metadata: { orgId: org, chargeId: order.chargeId } });
      expect(await linkStatus(session)).toBe("CLOSED");
    });

    it("pagamento parcial, moeda diferente e link emitido enquanto a cobrança muda", async () => {
      const order = await start({ billed: true });
      const session = await link(order.chargeId, O);
      await expect(paidLink(session, order.chargeId, O, "pi_usd_" + uuid(), "usd")).rejects.toThrow("Conciliação necessária");
      expect(await db.payment.count({ where: { chargeId: order.chargeId } })).toBe(0);
      await pay(order.chargeId, 5000);
      await expect(link(order.chargeId, O)).rejects.toMatchObject({ response: { code: "CHARGE_PARTIALLY_PAID" } });

      const racing = await start({ billed: true });
      const sessions = (payments as any).stripe.checkout.sessions, create = sessions.create;
      sessions.create = async (...args: any[]) => { const made = await create(...args); await cancel(racing, 4, true); return made; };
      await expect(link(racing.chargeId, O)).rejects.toThrow("Nenhum link foi entregue");
      sessions.create = create;
      expect(await db.chargePaymentLink.findMany({ where: { chargeId: racing.chargeId }, select: { status: true } })).toEqual([{ status: "CLOSING" }]);
      expect(await drain()).toBe(0);
    });
  });

  describe("repetição e concorrência", () => {
    it("a mesma chave registra uma vez; com outros dados é recusada", async () => {
      const order = await start({ paid: [O] });
      const entryKey = "ca-" + uuid();
      const replies = await Promise.all([1, 2, 3].map(() => http("post", `commerce/sales-orders/${order.id}/cancellations`)
        .send({ entryKey, reason: "Repetido", adjustCharge: false, lines: [{ orderLineId: order.lines[0].id, quantity: 4 }] })));
      expect(replies.map((reply) => reply.status)).toEqual([201, 201, 201]);
      expect((await detail(order.id)).cancellations).toHaveLength(1);
      await cancel(order, 3, false, 409, { entryKey });
      const [{ id: payment }] = (await settlement(order.id)).payments;
      const key = "rf-" + uuid();
      const twice = await Promise.all([1, 2, 3].map(() => http("post", `finance/payments/${payment}/refunds`).send({ entryKey: key, amountCents: 7200, refundedOn: today(), reason: "Pix devolvido" })));
      expect(twice.map((reply) => reply.status)).toEqual([201, 201, 201]);
      expect(await db.paymentRefund.count({ where: { paymentId: payment } })).toBe(1);
      await refund(payment, 7100, 409, { entryKey: key });
    });

    it("dois reembolsos ao mesmo tempo nunca passam do saldo a devolver", async () => {
      const order = await start({ paid: [O] });
      await cancel(order, 4);
      const [{ id: payment }] = (await settlement(order.id)).payments;
      const race = await Promise.all([1, 2, 3, 4].map(() => http("post", `finance/payments/${payment}/refunds`).send({ entryKey: "rf-" + uuid(), amountCents: 7200, refundedOn: today(), reason: "Corrida" })));
      expect(race.map((reply) => reply.status).sort()).toEqual([201, 400, 400, 400]);
      await expectMoney(order.id, { net: 11800, received: O, refunded: 7200, toCharge: 0, toReturn: 0 });
    });

    it("enviar e cancelar as mesmas peças: só um vence, e a reserva fecha", async () => {
      for (let round = 0; round < 6; round += 1) {
        const before = await stock(item.id);
        const order = await start({ billed: true });
        const line = order.lines[0].id;
        const [shipped, canceled] = await Promise.all([
          http("post", `commerce/sales-orders/${order.id}/shipments`).send({ entryKey: "sh-" + uuid(), lines: [{ orderLineId: line, quantity: 7 }] }),
          http("post", `commerce/sales-orders/${order.id}/cancellations`).send({ entryKey: "ca-" + uuid(), reason: "Corrida", adjustCharge: true, lines: [{ orderLineId: line, quantity: 7 }] }),
        ]);
        expect([shipped.status, canceled.status].sort()).toEqual([201, 409]);
        const after = await stock(item.id);
        expect(after.reservedQuantity - before.reservedQuantity).toBe(3);
        expect(before.onHand - after.onHand).toBe(shipped.status === 201 ? 7 : 0);
      }
    });

    it("pagar, devolver, cancelar, enviar, ajustar e receber pelo link ao mesmo tempo preserva todas as regras", async () => {
      const failures: string[] = [];
      for (let round = 0; round < 12; round += 1) {
        const order = await start({ shipped: 5, billed: true });
        const line = order.lines[0].id, session = await link(order.chargeId, O);
        const replies = await Promise.allSettled([
          http("post", `finance/charges/${order.chargeId}/pay`).send({ amountCents: 6000, method: "PIX", idempotencyKey: "p-" + uuid() }),
          http("post", `commerce/sales-orders/${order.id}/returns`).send({ entryKey: "re-" + uuid(), reason: "Corrida", adjustCharge: round % 2 === 0, lines: [{ orderLineId: line, quantity: 2, condition: "SELLABLE" }] }),
          http("post", `commerce/sales-orders/${order.id}/cancellations`).send({ entryKey: "ca-" + uuid(), reason: "Corrida", adjustCharge: round % 3 === 0, lines: [{ orderLineId: line, quantity: 3 }] }),
          http("post", `commerce/sales-orders/${order.id}/shipments`).send({ entryKey: "sh-" + uuid(), lines: [{ orderLineId: line, quantity: 2 }] }),
          http("post", `finance/charges/${order.chargeId}/reconcile`).send({ expectedChargeCents: 13600 }),
          paidLink(session, order.chargeId, O),
          paidLink(session, order.chargeId, O),
        ]);
        for (const reply of replies) if (reply.status === "fulfilled" && (reply.value as any).status >= 500) failures.push(JSON.stringify((reply.value as any).body));
        await paidLink(session, order.chargeId, O); // o provedor repete até confirmar
        const after = await detail(order.id), money = after.money;
        const row = after.lines[0];
        expect(row.shippedQuantity + row.canceledQuantity + row.pendingQuantity).toBe(10);
        expect(money.netCents).toBe(O - (row.returnedQuantity + row.canceledQuantity) * 1800);
        const paid = await db.payment.findMany({ where: { chargeId: order.chargeId } });
        expect(paid.filter((payment) => payment.externalRef)).toHaveLength(1);
        expect(money.receivedCents).toBe(paid.reduce((sum, payment) => sum + payment.amountCents, 0));
        expect(money.toChargeCents * money.toReturnCents).toBe(0);
        expect(money.toReturnCents).toBe(Math.max(0, money.receivedCents - money.netCents));
        expect(await db.chargePaymentLink.count({ where: { chargeId: order.chargeId, status: "OPEN" } })).toBe(0);
      }
      expect(failures).toEqual([]);
      expect(await drain()).toBe(0);
    });
  });

  it("isola as empresas e respeita os papéis em cada rota nova", async () => {
    const order = await start({ shipped: 6, paid: [O] });
    const lines = [{ orderLineId: order.lines[0].id, quantity: 1 }];
    await giveBack(order, 1);
    const [payment] = (await settlement(order.id)).payments;
    const saved = (await refund(payment.id, 100)).data.payments[0].refunds[0].id;
    const routes: Array<["post" | "patch", string, object, "ADMIN" | "BOTH"]> = [
      ["post", `commerce/sales-orders/${order.id}/closing-preview`, { action: "CANCEL", lines }, "ADMIN"],
      ["post", `commerce/sales-orders/${order.id}/cancellations`, { entryKey: "ca-" + uuid(), reason: "Papel", adjustCharge: false, lines }, "ADMIN"],
      ["post", `commerce/sales-orders/${order.id}/cancel`, { reason: "Papel", adjustCharge: false }, "ADMIN"],
      ["patch", `commerce/sales-orders/${order.id}/customer`, { customerId: customer.id, expectedVersion: 0 }, "ADMIN"],
      ["post", `finance/charges/${order.chargeId}/reconcile`, { expectedChargeCents: O }, "BOTH"],
      ["post", `commerce/sales-orders/${order.id}/charges/${order.chargeId}/reconcile`, { expectedChargeCents: O }, "ADMIN"],
      ["post", `finance/payments/${payment.id}/refunds`, { entryKey: "rf-" + uuid(), amountCents: 100, refundedOn: today(), reason: "Papel" }, "BOTH"],
      ["post", `finance/payments/refunds/${saved}/reverse`, { reason: "Papel" }, "BOTH"],
    ];
    const snapshot = JSON.stringify(await detail(order.id));
    await http("get", `finance/charges/order-settlements/${order.id}`, "ADMIN", foreign).expect(404);
    expect((await http("get", "finance/charges/suspended", "ADMIN", foreign).expect(200)).body.data).toEqual([]);
    for (const path of [`finance/charges/order-settlements/${order.id}`, "finance/charges/suspended"]) await http("get", path, "STAFF").expect(403);
    for (const [method, path, body, roles] of routes) {
      await send(method, path, body, 404, "ADMIN", foreign);
      for (const role of ["STAFF", "VIEWER", ...(roles === "ADMIN" ? ["MANAGER"] : [])]) await send(method, path, body, 403, role);
    }
    expect(JSON.stringify(await detail(order.id))).toBe(snapshot);
    await expect(payments.createCheckoutSession({ orgId: foreign, chargeId: order.chargeId, customerId: customer.id, amount: O, description: "x", successUrl: "x", cancelUrl: "x" })).rejects.toThrow("não encontrada");
  });

  it("a Auditoria guarda autor, motivo e valores antes e depois de cada operação", async () => {
    const order = await start({ shipped: 6, billed: true });
    await cancel(order, 4, true);
    const audit = new AuditAdminService(db as any);
    const [canceled] = (await audit.listEvents({ orgId: org, entityId: order.id })).data;
    expect(canceled).toMatchObject({
      action: "SALES_ORDER_ITEMS_CANCELED", actorName: "Marina",
      metadata: { reason: "Cliente desistiu", valueCents: 7200, chargeAdjusted: true, items: "4 × PECA", before: { netCents: O, chargeAmountCents: O }, after: { netCents: 11800, chargeAmountCents: 11800 } },
    });
    const [adjusted] = (await audit.listEvents({ orgId: org, entityId: order.chargeId })).data;
    expect(adjusted).toMatchObject({ action: "CHARGE_ADJUSTED", actorName: "Marina", metadata: { reason: "Cliente desistiu", before: { amountCents: O }, after: { amountCents: 11800 } } });
  });

  it("nada fica gravado pela metade quando o último passo falha", async () => {
    const order = await start({ billed: true });
    const session = await link(order.chargeId, O);
    const [before, products] = [JSON.stringify(await detail(order.id)), await stock(item.id)];
    // Reserva adulterada: a liberação falha depois de o valor, a cobrança e o link já terem mudado na transação.
    const [reservation] = await db.stockReservation.findMany({ where: { orgId: org, salesOrderId: order.id } });
    await db.stockReservation.update({ where: { id: reservation.id }, data: { quantity: 2 } });
    await cancel(order, 4, true, 409);
    await db.stockReservation.update({ where: { id: reservation.id }, data: { quantity: 10 } });
    expect(JSON.stringify(await detail(order.id))).toBe(before);
    expect(await stock(item.id)).toEqual(products);
    expect(await linkStatus(session)).toBe("OPEN");
  });

  describe("versão mínima e travas do banco", () => {
    const off = async (run: () => Promise<void>) => {
      delete process.env.COMMERCIAL_CLOSING_WRITES_ENABLED;
      try { await run(); } finally { process.env.COMMERCIAL_CLOSING_WRITES_ENABLED = "true"; }
    };

    it("com a gravação desligada, lê o que foi registrado, protege a cobrança e recusa o novo", async () => {
      const order = await start({ shipped: 6, paid: [7000] });
      await cancel(order, 2);
      const [payment] = (await settlement(order.id)).payments;
      const before = (await detail(order.id)).money;
      await off(async () => {
        const seen = await detail(order.id);
        expect(seen).toMatchObject({ money: before, closingEnabled: false });
        expect(seen.money.charge).toMatchObject({ suspended: true, correctCents: 15400 });
        await cancel(order, 2, false, 409);
        await refund(payment.id, 100, 409);
        await send("patch", `commerce/sales-orders/${order.id}/customer`, { customerId: customer.id, expectedVersion: 0 }, 409);
        expect((await detail(order.id)).money).toEqual(before);
        // Ajuste, envio do que falta e devolução continuam.
        await send("post", `finance/charges/${order.chargeId}/reconcile`, { expectedChargeCents: 15400 });
        await ship(order, 3, 409);
        await ship(order, 2);
        await giveBack(order, 1, true);
        await expectMoney(order.id, { net: 13600, received: 7000, toCharge: 6600, toReturn: 0, status: "FULFILLED", charge: open(13600) });
        // Cancelar o pedido inteiro funciona como antes: só sem cobrança, e sem registro novo.
        const billed = await start({ billed: true });
        await send("post", `commerce/sales-orders/${billed.id}/cancel`, { reason: "Desistiu", adjustCharge: true }, 409);
        const plain = await start({});
        await send("post", `commerce/sales-orders/${plain.id}/cancel`, { reason: "Desistiu" });
        const canceled = await expectMoney(plain.id, { net: 0, toCharge: 0, toReturn: 0, status: "CANCELED" });
        expect([canceled.cancelReason, canceled.cancellations]).toEqual(["Desistiu", []]);
      });
    });

    it("o banco recusa o que uma versão antiga tentaria gravar", async () => {
      const order = await start({ shipped: 6 });
      await cancel(order, 4);
      const line = order.lines[0].id;
      // Enviar item cancelado, com a condição da versão antiga.
      await expect(db.$executeRaw`UPDATE "SalesOrderLine" SET "shippedQuantity" = "shippedQuantity" + 1 WHERE id = ${line} AND "shippedQuantity" + 1 <= quantity`).rejects.toThrow();
      // Cobrar o valor original.
      const data = { orgId: org, customerId: customer.id, salesOrderId: order.id, dueDate: new Date(), status: "PENDING" as const };
      await expect(db.charge.create({ data: { ...data, amountCents: O } })).rejects.toThrow("passa do valor do pedido");
      const issued = await db.charge.create({ data: { ...data, amountCents: 11800 } });
      await expect(db.charge.update({ where: { id: issued.id }, data: { amountCents: 11801 } })).rejects.toThrow("passa do valor do pedido");
      // Receber manualmente acima do correto; o pagamento do provedor entra.
      await giveBack(order, 1);
      const money = { orgId: org, chargeId: issued.id, method: "PIX" as const };
      await expect(db.payment.create({ data: { ...money, amountCents: 11800 } })).rejects.toThrow("passa do valor do pedido");
      const paid = await db.payment.create({ data: { ...money, amountCents: 10000 } });
      await expect(db.payment.create({ data: { ...money, amountCents: 1 } })).rejects.toThrow("passa do valor do pedido");
      const card = await db.payment.create({ data: { ...money, method: "CARD", amountCents: 11800, externalRef: "stripe:pi_" + uuid() } });
      // Reembolso acima do pagamento, manual de pagamento do provedor ou sem autor e motivo.
      const back = { orgId: org, currency: "BRL", refundedAt: new Date() };
      const manual = { ...back, source: "MANUAL", entryKey: "rf-" + uuid(), requestHash: "x", reason: "Teste", actorUserId: actor };
      await expect(db.paymentRefund.create({ data: { ...manual, paymentId: paid.id, amountCents: 10001 } })).rejects.toThrow("passa do pagamento");
      await expect(db.paymentRefund.create({ data: { ...manual, paymentId: card.id, amountCents: 1 } })).rejects.toThrow("reembolsado no provedor");
      await expect(db.paymentRefund.create({ data: { ...manual, reason: null, paymentId: paid.id, amountCents: 1 } })).rejects.toThrow();
      await expect(db.paymentRefund.create({ data: { ...back, paymentId: paid.id, amountCents: 1 } })).rejects.toThrow();
    });
  });

  describe("conferência integrada, depois de tudo o que as suítes acima registraram", () => {
    it("Pedidos, Estoque, Financeiro, Indicadores e Dashboard fecham entre si", async () => {
      const month = today().slice(0, 7);
      const orders = await db.salesOrder.findMany({ where: { orgId: org }, include: { lines: true, cancellations: true, returns: true } });
      const money = await Promise.all(orders.map(async (order) => (await detail(order.id)).money));
      const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
      const alive = orders.filter((order) => order.status !== "CANCELED");
      const kept = (order: (typeof orders)[number]) => order.totalCents - sum(order.cancellations.map((entry) => entry.valueCents));

      const indicators = await new SalesIndicatorsService(db as any).summary(org, { month } as any);
      const dashboard = await new CommercialInsightsService(db as any, new SalesOrdersService(db as any, finance)).insights(org, month);
      const monitor = await new SalesMonitorService(db as any).monitor(org);
      const total = (metric: "registered" | "shipped" | "received" | "returned") => indicators.indicators[metric].cents;
      // Registradas: o mesmo valor nos três lugares, sem os itens cancelados.
      expect(dashboard.registered).toEqual({ orders: alive.length, totalCents: sum(alive.map(kept)) });
      expect(total("registered")).toBe(dashboard.registered.totalCents);
      expect(monitor.today.revenueCents).toBe(dashboard.registered.totalCents);
      expect(dashboard.today.totalCents).toBe(dashboard.registered.totalCents);
      // Expedidas: concluídos, já sem o que foi cancelado.
      const done = orders.filter((order) => order.status === "FULFILLED");
      expect(dashboard.shipped).toEqual({ orders: done.length, totalCents: sum(done.map(kept)), units: sum(done.flatMap((order) => order.lines.map((line) => line.quantity - line.canceledQuantity))) });
      // Enviadas nos concluídos: itens − desconto − cancelado, no centavo.
      const sentOf = async (id: string) => sum((await new SalesIndicatorsService(db as any).order(org, id)).history.filter((entry) => entry.metric === "shipped").map((entry) => entry.cents));
      for (const order of done) expect([order.id, await sentOf(order.id)]).toEqual([order.id, kept(order) - order.shippingCents]);
      expect(total("returned")).toBe(sum(orders.flatMap((order) => order.returns.map((entry) => entry.creditCents))));
      // Recebido − reembolsado: pedidos, razão, Financeiro e Indicadores.
      const net = sum(money.map((entry) => entry.receivedCents - entry.refundedCents));
      const ledger = await db.financialReceiptEntry.findMany({ where: { orgId: org } });
      expect(sum(ledger.map((entry) => (entry.kind === "REFUND" ? -entry.amountCents : entry.amountCents)))).toBe(net);
      expect((await finance.overview(org)).paidAmountCents).toBe(net);
      expect(total("received")).toBe(net);
      // Reserva de cada produto = o que falta enviar.
      const reserved = await db.stockReservation.groupBy({ by: ["productId"], where: { orgId: org, releasedAt: null, consumedAt: null }, _sum: { quantity: true } });
      for (const { productId, _sum } of reserved) expect((await stock(productId)).reservedQuantity).toBe(_sum.quantity);
      expect((await stock(item.id)).reservedQuantity).toBe(sum(orders.flatMap((order) => order.lines.filter((line) => line.productId === item.id && order.status === "OPEN").map((line) => line.pendingQuantity))));
      // Nenhuma cobrança aberta acima do correto sem estar suspensa.
      for (const entry of money) if (entry.charge && entry.charge.status !== "PAID") expect(entry.charge.suspended).toBe(entry.charge.amountCents > entry.charge.correctCents);
    });
  });
});
