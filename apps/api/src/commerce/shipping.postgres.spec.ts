import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { AuditAdminService } from "../audit/audit-admin.service";
import { FinanceService } from "../finance/finance.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { PrismaService } from "../prisma/prisma.service";
import { PosController, PosService } from "./pos";
import { SalesOrdersController, SalesOrdersService } from "./sales-orders";
import { ShippingController, ShippingService } from "./shipping";

/**
 * Comercial · Lote 5 — Separação e envio com PostgreSQL isolado: fila compacta, bancada, envio, histórico e correção de
 * rastreio, de ponta a ponta pelas rotas reais. A correção nunca baixa estoque, gera cobrança ou envia de novo.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.SHIPPING_TEST_DATABASE_URL === url ? describe : describe.skip)("Shipping workspace with isolated PostgreSQL (Comercial · Lote 5)", () => {
  jest.setTimeout(60_000);
  let app: any, db: PrismaClient, service: ShippingService;
  const org = uuid(), foreign = uuid(), actor = uuid(), stranger = uuid();
  const DAY = 86_400_000;
  // 22h30 do dia 29 em São Paulo já é dia 30 em UTC: a espera conta dias do calendário da empresa.
  const now = new Date("2026-12-30T01:30:00.000Z");
  const p: Record<string, any> = {};
  let ana: any, foreignOrder: any, foreignShipment: any;
  const http = (method: "get" | "post" | "patch", path: string, role = "ADMIN", tenant = org, user = actor) =>
    request(app.getHttpServer())[method]("/commerce/" + path).set("x-test-actor", user).set("x-test-org", tenant).set("x-test-role", role);
  const get = async (path: string, tenant = org) => (await http("get", path, "ADMIN", tenant).expect(200)).body;
  const sell = async (lines: Array<[any, number]>, extra: Record<string, unknown> = {}, tenant = org) =>
    (await http("post", "sales-orders", "ADMIN", tenant).send({ entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: lines.map(([product, quantity]) => ({ productId: product.id, quantity })), ...extra }).expect(201)).body;
  const ship = (order: any, lines: Array<[string, number]>, extra: Record<string, unknown> = {}, tenant = org) =>
    http("post", `sales-orders/${order.id}/shipments`, "ADMIN", tenant).send({
      entryKey: "shp-" + uuid(), lines: lines.map(([sku, quantity]) => ({ orderLineId: order.lines.find((line: any) => line.sku === sku).id, quantity })), ...extra,
    });
  const age = (order: any, createdAt: Date) => db.salesOrder.update({ where: { id: order.id }, data: { createdAt } });
  /** Tudo o que um envio muda e uma correção de rastreio não pode mudar. */
  const ledger = async (orgId = org) => JSON.stringify({
    products: await db.inventoryProduct.findMany({ where: { orgId }, orderBy: { id: "asc" }, select: { id: true, onHand: true, reservedQuantity: true, damagedQuantity: true } }),
    movements: await db.stockMovement.count({ where: { orgId } }),
    reservations: await db.stockReservation.findMany({ where: { orgId }, orderBy: { id: "asc" } }),
    orders: await db.salesOrder.findMany({ where: { orgId }, orderBy: { id: "asc" } }),
    lines: await db.salesOrderLine.findMany({ where: { orgId }, orderBy: { id: "asc" } }),
    shipmentLines: await db.shipmentLine.findMany({ where: { orgId }, orderBy: { id: "asc" } }),
    shipments: (await db.shipment.findMany({ where: { orgId }, orderBy: { id: "asc" } })).map(({ carrier: _c, trackingCode: _t, ...rest }) => rest),
    charges: await db.charge.findMany({ where: { orgId }, orderBy: { id: "asc" } }),
    outbox: await db.operationalOutboxEvent.count({ where: { orgId } }),
  });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: "Envios", slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })) });
    const product = (orgId: string, sku: string, data: Record<string, unknown> = {}) =>
      db.inventoryProduct.create({ data: { orgId, sku, name: `Peça ${sku}`, currency: "BRL", onHand: 1000, saleCents: 1000, ...data } as any });
    p.cable = await product(org, "CABO", { barcode: "7891", binLocation: "A-10", weightGrams: 100 });
    p.plug = await product(org, "PLUGUE", { barcode: "7892", binLocation: "A-2" });
    p.tape = await product(org, "FITA", { barcode: "789dup" });
    p.twin = await product(org, "GEMEO", { barcode: "789DUP" });
    p.kit = await product(org, "KIT", { kind: "KIT", onHand: 0, kitComponents: { create: [{ componentId: p.cable.id, quantity: 2 }, { componentId: p.plug.id, quantity: 1 }] } });
    p.foreign = await product(foreign, "CABO", { barcode: "7891" });
    ana = await db.customer.create({ data: { orgId: org, name: "Ateliê Ana", phone: "11900000001", address: "Rua Fictícia, 10" } });
    await db.user.createMany({ data: [[actor, org], [stranger, foreign]].map(([id, orgId]) => ({ id, orgId, email: `${id}@example.test`, password: "x", role: "ADMIN" })) as any });
    await db.person.create({ data: { orgId: org, userId: actor, name: "Marina", role: "ADMIN" } as any });
    await db.person.create({ data: { orgId: foreign, userId: stranger, name: "Pessoa de outra empresa", role: "ADMIN" } as any });
    const module = await Test.createTestingModule({
      controllers: [ShippingController, SalesOrdersController, PosController],
      providers: [ShippingService, SalesOrdersService, PosService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          if (!req.headers["x-test-actor"]) throw new UnauthorizedException();
          req.user = { sub: req.headers["x-test-actor"], orgId: req.headers["x-test-org"], role: req.headers["x-test-role"] };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    // As mesmas opções do servidor publicado, inclusive a conversão implícita da consulta.
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: true } }));
    await app.init();
    service = module.get(ShippingService);
    foreignOrder = await sell([[p.foreign, 3]], {}, foreign);
    foreignShipment = (await ship(foreignOrder, [["CABO", 1]], { carrier: "Alheia", trackingCode: "ALHEIO-1" }, foreign).expect(201)).body.shipments[0];
  });

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    for (const model of ["auditEvent", "posPayment", "stockMovement", "salesReturnLine", "salesReturn", "shipmentLine", "shipment", "stockReservation", "charge", "salesOrderLine", "salesOrder", "cashMovement", "cashRegisterSession",
      "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent", "customer", "person", "user"]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("guards roles, tenants and input on every route", async () => {
    const routes = ["queue", `orders/${foreignOrder.id}`, "shipments", `shipments/${foreignShipment.id}`].map((path) => "shipping/" + path);
    const correction = { carrier: "X", trackingCode: "Y", expectedCarrier: "Alheia", expectedTrackingCode: "ALHEIO-1" };
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
      for (const path of routes) await http("get", path, role).expect(403);
      await http("patch", routes[3], role).send(correction).expect(403);
    }
    // Registros de outra empresa não existem para esta, nem para corrigir.
    await http("get", routes[1]).expect(404);
    await http("get", routes[3]).expect(404);
    await http("patch", routes[3]).send(correction).expect(404);
    expect(await db.shipment.findUniqueOrThrow({ where: { id: foreignShipment.id } })).toMatchObject({ carrier: "Alheia", trackingCode: "ALHEIO-1" });
    for (const query of ["page=0", "page=x", "situation=OPEN", "situation=CHECKING", "waitDays=0", "waitDays=1.5", "charge=CANCELED", "checking=abc", `checking=${Array.from({ length: 51 }, uuid).join(",")}`, "q=" + "x".repeat(121), "orgId=" + foreign])
      await http("get", "shipping/queue?" + query).expect(400);
    for (const query of ["tracking=maybe", "days=0", "orgId=" + foreign]) await http("get", "shipping/shipments?" + query).expect(400);
    await http("get", "shipping/orders/abc").expect(400);
  });

  it("walks the whole flow: queue, bench, partial shipment, history, tracking correction and completion", async () => {
    // 3 cabos avulsos e 2 kits (2 cabos e 1 plugue cada): o cabo é compartilhado entre os dois itens.
    const order = await sell([[p.cable, 3], [p.kit, 2]], { customerId: ana.id, notes: "Entregar só pela manhã" });
    const before = await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cable.id } });
    const queue = await get("shipping/queue");
    expect(queue).toMatchObject({ total: 1, page: 1, pages: 1, pendingUnits: 5, totals: { ALL: 1, NEW: 1, PARTIAL: 0, CHECKING: 0 } });
    expect(queue.items[0]).toEqual({ id: order.id, createdAt: expect.any(String), customer: { id: ana.id, name: "Ateliê Ana" }, hasNotes: true, charge: null, lineCount: 2, quantity: 5, shippedQuantity: 0 });

    const bench = await get(`shipping/orders/${order.id}`);
    expect(bench).toMatchObject({ id: order.id, status: "OPEN", order: { notes: "Entregar só pela manhã", customer: { name: "Ateliê Ana", address: "Rua Fictícia, 10" }, charge: null, sharedBarcodes: [] } });
    expect(bench.order.lines.map((line: any) => [line.sku, line.pending, line.binLocation, line.components.map((c: any) => [c.sku, c.quantityPerKit, c.barcode, c.binLocation])])).toEqual([
      ["CABO", 3, "A-10", []], ["KIT", 2, null, [["CABO", 2, "7891", "A-10"], ["PLUGUE", 1, "7892", "A-2"]]],
    ]);
    expect(bench.order.packageEstimate).toMatchObject({ units: 5, weightGrams: 700, missingWeight: ["PLUGUE"] });

    // Envio parcial, três vezes com a mesma chave: uma baixa só.
    const body = { entryKey: "shp-" + uuid(), carrier: "Correios", notes: "Volume 1", lines: [{ orderLineId: order.lines.find((l: any) => l.sku === "KIT").id, quantity: 1 }, { orderLineId: order.lines.find((l: any) => l.sku === "CABO").id, quantity: 2 }] };
    const replays = await Promise.all([1, 2, 3].map(() => http("post", `sales-orders/${order.id}/shipments`).send(body)));
    expect(replays.map((reply) => reply.status)).toEqual([201, 201, 201]);
    const shipmentId = replays[0].body.shipments[0].id;
    expect(await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cable.id } })).toMatchObject({ onHand: before.onHand - 4, reservedQuantity: before.reservedQuantity - 4 });
    expect(await get("shipping/queue")).toMatchObject({ pendingUnits: 2, totals: { ALL: 1, NEW: 0, PARTIAL: 1, CHECKING: 0 }, items: [{ quantity: 5, shippedQuantity: 3 }] });
    expect((await get(`shipping/orders/${order.id}`)).order.lines.map((line: any) => [line.sku, line.shippedQuantity, line.pending])).toEqual([["CABO", 2, 1], ["KIT", 1, 1]]);

    const history = await get("shipping/shipments");
    expect(history).toMatchObject({ total: 1, totals: { ALL: 1, WITH: 0, WITHOUT: 1 } });
    expect(history.items[0]).toEqual({ id: shipmentId, shippedAt: expect.any(String), carrier: "Correios", trackingCode: null, author: "Marina", units: 3, partial: true, order: { id: order.id, customer: { id: ana.id, name: "Ateliê Ana" } } });
    const detail = await get(`shipping/shipments/${shipmentId}`);
    expect(detail).toMatchObject({ notes: "Volume 1", author: "Marina", order: { id: order.id, status: "OPEN", charge: null, pendingUnits: 2 }, changes: [] });
    expect(detail.lines.map((line: any) => [line.sku, line.quantity])).toEqual([["CABO", 2], ["KIT", 1]]);

    // Correção: só transportadora e rastreio mudam.
    const untouched = await ledger();
    const corrected = (await http("patch", `shipping/shipments/${shipmentId}`).send({ carrier: " Rápido Sul ", trackingCode: " RS-1 ", expectedCarrier: "Correios", expectedTrackingCode: null }).expect(200)).body;
    expect(corrected).toMatchObject({ carrier: "Rápido Sul", trackingCode: "RS-1", changes: [{ author: "Marina", before: { carrier: "Correios", trackingCode: null } }] });
    expect(await ledger()).toBe(untouched);
    // O envio original repetido depois da correção continua reconhecido: não baixa de novo nem desfaz o rastreio.
    await http("post", `sales-orders/${order.id}/shipments`).send(body).expect(201);
    expect(await ledger()).toBe(untouched);
    expect(await get(`shipping/shipments/${shipmentId}`)).toMatchObject({ carrier: "Rápido Sul", trackingCode: "RS-1" });

    // Conclusão pela mesma rota; o pedido sai da fila e da bancada.
    await ship(order, [["CABO", 1], ["KIT", 1]], { trackingCode: "RS-2" }).expect(201);
    expect(await get("shipping/queue")).toMatchObject({ total: 0, items: [], pendingUnits: 0 });
    expect(await get(`shipping/orders/${order.id}`)).toEqual({ id: order.id, status: "FULFILLED", order: null, registered: null });
    expect(await get("shipping/shipments")).toMatchObject({ total: 2, totals: { ALL: 2, WITH: 2, WITHOUT: 0 } });
    // A devolução continua no pedido e não altera o histórico de envios.
    await http("post", `sales-orders/${order.id}/returns`).send({ entryKey: "rt-" + uuid(), reason: "avaria", lines: [{ orderLineId: order.lines.find((l: any) => l.sku === "KIT").id, quantity: 1, condition: "SELLABLE" }] }).expect(201);
    expect((await get(`shipping/shipments/${shipmentId}`)).lines.map((line: any) => line.quantity)).toEqual([2, 1]);
  });

  it("corrects the tracking once under concurrency, audits it and never overwrites someone else's change", async () => {
    const order = await sell([[p.plug, 2]]);
    const { id } = (await ship(order, [["PLUGUE", 2]], { carrier: "Correios", trackingCode: "ERRADO" }).expect(201)).body.shipments[0];
    const events = () => db.auditEvent.findMany({ where: { orgId: org, entityType: "Shipment", entityId: id }, orderBy: { createdAt: "asc" } });
    const send = (carrier: string, trackingCode: string, seen: [string | null, string | null] = ["Correios", "ERRADO"]) =>
      http("patch", `shipping/shipments/${id}`).send({ carrier, trackingCode, expectedCarrier: seen[0], expectedTrackingCode: seen[1] });
    const untouched = await ledger();
    // A mesma correção três vezes ao mesmo tempo: um registro na Auditoria.
    expect((await Promise.all([1, 2, 3].map(() => send("Correios", "CERTO")))).map((reply) => reply.status)).toEqual([200, 200, 200]);
    expect(await events()).toEqual([expect.objectContaining({
      action: "SHIPMENT_TRACKING_UPDATED", actorUserId: actor, metadata: { salesOrderId: order.id, before: { carrier: "Correios", trackingCode: "ERRADO" }, after: { carrier: "Correios", trackingCode: "CERTO" } },
    })]);
    // Na tela da Auditoria, o autor tem nome e pode ser filtrado.
    const audit = new AuditAdminService(db as any);
    const [event] = (await audit.listEvents({ orgId: org, entityId: id })).data;
    expect(event).toMatchObject({ actorName: "Marina", action: "SHIPMENT_TRACKING_UPDATED" });
    expect((await audit.listEvents({ orgId: org, entityId: id, actorPersonId: event.actorPersonId! })).data).toHaveLength(1);
    // Quem ainda via o valor antigo recebe conflito.
    await send("Outra", "OUTRO").expect(409);
    const race = await Promise.all(["A", "B", "C"].map((code) => send("Correios", code, ["Correios", "CERTO"])));
    expect(race.map((reply) => reply.status).sort()).toEqual([200, 409, 409]);
    expect(await events()).toHaveLength(2);
    // Limpar é permitido; campos do envio não são aceitos.
    const current = await db.shipment.findUniqueOrThrow({ where: { id } });
    expect((await send("", "", [current.carrier, current.trackingCode]).expect(200)).body).toMatchObject({ carrier: null, trackingCode: null });
    for (const extra of [{ lines: [] }, { notes: "x" }, { orgId: foreign }, { shippedAt: "2020-01-01" }])
      await http("patch", `shipping/shipments/${id}`).send({ carrier: "", trackingCode: "", expectedCarrier: null, expectedTrackingCode: null, ...extra }).expect(400);
    await http("patch", `shipping/shipments/${id}`).send({ carrier: "x".repeat(81), trackingCode: "", expectedCarrier: null, expectedTrackingCode: null }).expect(400);
    await http("patch", `shipping/shipments/${id}`).send({ carrier: "X", trackingCode: "Y" }).expect(400);
    expect(await ledger()).toBe(untouched);
  });

  describe("one attempt, one shipment", () => {
    const lineOf = (order: any, sku: string) => order.lines.find((line: any) => line.sku === sku).id;
    /** Como a bancada envia: a chave da tentativa e o que a tela mostrava como já enviado em cada item. */
    const send = (order: any, entryKey: string, lines: Array<[string, number, number?]>, extra: Record<string, unknown> = {}) =>
      http("post", `sales-orders/${order.id}/shipments`).send({
        entryKey, lines: lines.map(([sku, quantity, shippedQuantity]) => ({ orderLineId: lineOf(order, sku), quantity, ...(shippedQuantity === undefined ? {} : { shippedQuantity }) })), ...extra,
      });
    const bench = async (order: any, attempt: string, tenant = org) => (await http("get", `shipping/orders/${order.id}?attempt=${attempt}`, "ADMIN", tenant).expect(200)).body;
    const count = (order: any) => db.shipment.count({ where: { salesOrderId: order.id } });

    it("refuses a screen that did not see the last shipment, even with a new key", async () => {
      const order = await sell([[p.cable, 9]]);
      await send(order, "att-" + uuid(), [["CABO", 2, 0]]).expect(201);
      // O problema: sem dizer o que a tela via, outra chave é outro envio. É o contrato das abas anteriores.
      await send(order, "att-" + uuid(), [["CABO", 2]]).expect(201);
      expect(await count(order)).toBe(2);
      const before = await ledger();
      const stale = await send(order, "att-" + uuid(), [["CABO", 2, 2]]).expect(409);
      expect(stale.body.message).toContain("mudou depois que você abriu");
      expect(await ledger()).toBe(before);
      // Duas telas com a mesma leitura, ao mesmo tempo e com chaves diferentes: só uma envia.
      const race = await Promise.all([1, 2, 3].map(() => send(order, "att-" + uuid(), [["CABO", 1, 4]])));
      expect(race.map((reply) => reply.status).sort()).toEqual([201, 409, 409]);
      expect(await count(order)).toBe(3);
      for (const bad of [-1, 1.5, "x"]) await send(order, "att-" + uuid(), [["CABO", 1, bad as number]]).expect(400);
      await send(order, "att-" + uuid(), [["CABO", 4, 5]]).expect(201);
      expect(await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cable.id } })).toMatchObject({ reservedQuantity: 0 });
    });

    it("finds the attempt after a lost response and never registers it twice", async () => {
      const order = await sell([[p.cable, 3], [p.plug, 2]], { customerId: ana.id });
      const attempt = "att-" + uuid();
      expect((await bench(order, attempt)).registered).toBeNull();
      const { shipmentId } = (await send(order, attempt, [["CABO", 2, 0]], { carrier: "Correios" }).expect(201)).body;
      const before = await ledger();
      // A tela recarregou sem ver a resposta: a consulta do pedido diz se a tentativa foi registrada.
      expect(await bench(order, attempt)).toMatchObject({ status: "OPEN", registered: { shipmentId, units: 2, toCharge: false } });
      // Repetir igual, inclusive ao mesmo tempo, devolve o mesmo envio.
      const replays = await Promise.all([1, 2, 3].map(() => send(order, attempt, [["CABO", 2, 0]], { carrier: "Correios" })));
      expect(replays.map((reply) => [reply.status, reply.body.shipmentId])).toEqual([1, 2, 3].map(() => [201, shipmentId]));
      // A mesma tentativa com outros dados é recusada, não vira outro envio.
      await send(order, attempt, [["CABO", 1, 2]]).expect(409);
      await send(order, attempt, [["CABO", 2, 0]], { carrier: "Outra" }).expect(409);
      expect(await ledger()).toBe(before);
      // A chave só responde pelo próprio pedido e pela própria empresa.
      const other = await sell([[p.plug, 1]]);
      expect((await bench(other, attempt)).registered).toBeNull();
      expect((await bench(foreignOrder, attempt, foreign)).registered).toBeNull();
      await http("get", `shipping/orders/${order.id}?attempt=${attempt}`, "ADMIN", foreign).expect(404);
      await http("get", `shipping/orders/${order.id}?attempt=curta`).expect(400);
      await http("get", `shipping/orders/${order.id}?attempt=${attempt}&orgId=${foreign}`).expect(400);
      // O último envio também é encontrado, mesmo sem nada mais a separar.
      const last = "att-" + uuid();
      const done = (await send(order, last, [["CABO", 1, 2], ["PLUGUE", 2, 0]]).expect(201)).body;
      expect(await bench(order, last)).toEqual({ id: order.id, status: "FULFILLED", order: null, registered: { shipmentId: done.shipmentId, units: 3, toCharge: true } });
      await http("post", `sales-orders/${other.id}/cancel`).send({ reason: "teste" }).expect(201);
    });

    it("answers each operator with their own shipment, also when they ship together", async () => {
      const order = await sell([[p.cable, 4], [p.plug, 7]]);
      const mine = "att-" + uuid(), theirs = "att-" + uuid();
      const [a, b] = await Promise.all([send(order, mine, [["CABO", 4, 0]]).expect(201), send(order, theirs, [["PLUGUE", 1, 0]]).expect(201)]);
      const keyOf = async (id: string) => (await db.shipment.findUniqueOrThrow({ where: { id } })).entryKey;
      expect([await keyOf(a.body.shipmentId), await keyOf(b.body.shipmentId)]).toEqual([mine, theirs]);
      // Outra pessoa envia depois, e a repetição do primeiro continua apontando para o primeiro.
      await send(order, "att-" + uuid(), [["PLUGUE", 1, 1]]).expect(201);
      const again = (await send(order, mine, [["CABO", 4, 0]]).expect(201)).body;
      expect(again.shipmentId).toBe(a.body.shipmentId);
      // O problema: o primeiro da lista é o mais recente do pedido, não o deste operador.
      expect(again.shipments[0].id).not.toBe(again.shipmentId);
      expect((await bench(order, mine)).registered).toMatchObject({ shipmentId: a.body.shipmentId, units: 4 });
      await send(order, "att-" + uuid(), [["PLUGUE", 5, 2]]).expect(201);
    });
  });

  it("reports barcodes used by more than one product, even outside the order, and only inside the company", async () => {
    const order = await sell([[p.tape, 1], [p.cable, 1]]);
    // A outra empresa também tem 7891: não conta. FITA e GEMEO diferem só na caixa das letras.
    expect((await get(`shipping/orders/${order.id}`)).order.sharedBarcodes).toEqual([
      { barcode: "789DUP", products: [{ productId: p.tape.id, sku: "FITA", name: "Peça FITA" }, { productId: p.twin.id, sku: "GEMEO", name: "Peça GEMEO" }] },
    ]);
    await db.inventoryProduct.update({ where: { id: p.twin.id }, data: { barcode: "7892" } });
    const kit = await sell([[p.kit, 1]]);
    expect((await get(`shipping/orders/${kit.id}`)).order.sharedBarcodes).toEqual([{ barcode: "7892", products: [expect.objectContaining({ sku: "GEMEO" }), expect.objectContaining({ sku: "PLUGUE" })] }]);
    await db.inventoryProduct.update({ where: { id: p.twin.id }, data: { barcode: null } });
    for (const { id } of [order, kit]) await http("post", `sales-orders/${id}/cancel`).send({ reason: "teste" }).expect(201);
    expect(await get(`shipping/orders/${order.id}`)).toEqual({ id: order.id, status: "CANCELED", order: null, registered: null });
  });

  it("filters, counts and pages the whole queue, not only the page shown", async () => {
    // 70 pedidos: 20 com envio parcial. Espera de i dias no calendário da empresa.
    const orders: any[] = [];
    for (let i = 0; i < 70; i += 1) {
      const order = await sell([[i % 2 ? p.cable : p.plug, 4]], i % 10 === 0 ? { customerId: ana.id } : {});
      if (i % 7 < 2) await ship(order, [[i % 2 ? "CABO" : "PLUGUE", 1]]).expect(201);
      await age(order, new Date(now.getTime() - i * DAY));
      orders.push(order);
    }
    const partial = orders.filter((_, i) => i % 7 < 2);
    const everyPage = async (query: Record<string, unknown> = {}) => {
      const first = await service.queue(org, { page: 1, ...query } as any, now);
      const items = [...first.items];
      for (let page = 2; page <= first.pages; page += 1) items.push(...(await service.queue(org, { page, ...query } as any, now)).items);
      expect(items).toHaveLength(first.total);
      return { ...first, items };
    };
    const all = await everyPage();
    expect(all).toMatchObject({ total: 70, pages: 3, totals: { ALL: 70, NEW: 70 - partial.length, PARTIAL: partial.length, CHECKING: 0 }, pendingUnits: 280 - partial.length });
    expect(all.items.map((item) => item.id)).toEqual([...orders].reverse().map((order) => order.id));
    expect((await everyPage({ situation: "PARTIAL" })).items.map((item) => item.id).sort()).toEqual(partial.map((order) => order.id).sort());
    expect(await everyPage({ situation: "NEW" })).toMatchObject({ total: 70 - partial.length, pendingUnits: 4 * (70 - partial.length) });
    // Espera: 2 dias civis ou mais deixa de fora hoje e ontem, mesmo perto da meia-noite.
    expect((await everyPage({ waitDays: 2 })).total).toBe(68);
    await age(orders[1], new Date("2026-12-28T02:30:00.000Z"));
    expect((await everyPage({ waitDays: 2 })).total).toBe(69);
    // Conferência do aparelho: conta só pedidos desta empresa que ainda estão na fila.
    const checking = [orders[0].id, orders[1].id, foreignOrder.id, uuid()];
    expect(await everyPage({ checking, situation: "CHECKING" })).toMatchObject({ total: 2, totals: { ALL: 70, CHECKING: 2 } });
    expect((await http("get", `shipping/queue?situation=CHECKING&checking=${checking.join(",")}`).expect(200)).body.total).toBe(2);
    // Busca por cliente, produto e código do pedido.
    expect((await everyPage({ q: "ateliê" })).total).toBe(7);
    expect((await everyPage({ q: "plugue" })).total).toBe(35);
    expect((await everyPage({ q: `#${orders[5].id.slice(0, 8).toUpperCase()}` })).items.map((item) => item.id)).toContain(orders[5].id);
    // Página que deixou de existir: a última válida.
    expect(await service.queue(org, { page: 9 } as any, now)).toMatchObject({ page: 3, pages: 3 });
    expect(await service.queue(foreign, { page: 1, checking } as any, now)).toMatchObject({ total: 1, totals: { ALL: 1, CHECKING: 1 } });

    const charge = (order: any, status: "PENDING" | "OVERDUE" | "PAID" | "CANCELED") =>
      db.charge.create({ data: { orgId: org, customerId: ana.id, salesOrderId: order.id, amountCents: 1000, currency: "BRL", status, dueDate: now } });
    await charge(orders[0], "PAID"); await charge(orders[10], "OVERDUE"); await charge(orders[20], "CANCELED");
    expect((await everyPage({ charge: "PAID" })).items).toEqual([expect.objectContaining({ id: orders[0].id, charge: "PAID" })]);
    expect((await everyPage({ charge: "OVERDUE" })).items.map((item) => item.id)).toEqual([orders[10].id]);
    // Cobrança cancelada não conta: o pedido aparece como sem cobrança.
    const none = await everyPage({ charge: "NONE" });
    expect(none.total).toBe(68);
    expect(none.items.find((item) => item.id === orders[20].id)?.charge).toBeNull();
    expect((await service.order(org, orders[10].id)).order?.charge).toBe("OVERDUE");
  });

  it("searches, filters and pages the history, keeps counter sales out and isolates companies", async () => {
    const all = await service.shipments(org, { page: 1 } as any);
    expect(all.totals.ALL).toBe(all.total);
    expect(all.totals.WITH + all.totals.WITHOUT).toBe(all.total);
    expect(all.items).toEqual([...all.items].sort((a, b) => b.shippedAt.getTime() - a.shippedAt.getTime()));
    for (const [q, total] of [["rs-2", 1], ["rápido", 1], ["ALHEIO", 0], ["Alheia", 0]] as const) expect((await service.shipments(org, { page: 1, q } as any)).total).toBe(total);
    expect((await service.shipments(org, { page: 1, tracking: "without" } as any)).total).toBe(all.totals.WITHOUT);
    expect((await service.shipments(org, { page: 1, tracking: "with" } as any)).items.every((item) => item.trackingCode)).toBe(true);
    // Texto vazio gravado por uma versão antiga é "sem rastreio".
    const blank = all.items.find((item) => !item.trackingCode)!;
    await db.shipment.update({ where: { id: blank.id }, data: { trackingCode: "" } });
    expect((await service.shipments(org, { page: 1 } as any)).totals).toEqual(all.totals);
    await db.shipment.update({ where: { id: blank.id }, data: { shippedAt: new Date(Date.now() - 40 * DAY) } });
    expect((await service.shipments(org, { page: 1, days: 30 } as any)).total).toBe(all.total - 1);
    expect(await service.shipments(org, { page: 99 } as any)).toMatchObject({ page: all.pages });
    expect((await service.shipments(foreign, { page: 1 } as any)).items).toEqual([expect.objectContaining({ id: foreignShipment.id, author: null })]);
    // Autor de outra empresa nunca vira nome.
    await db.shipment.update({ where: { id: blank.id }, data: { actorUserId: stranger } });
    expect((await service.shipment(org, blank.id)).author).toBeNull();
    // Venda do balcão: sai do histórico e não pode ter o rastreio corrigido.
    await http("post", "pos/session").send({ entryKey: "cx-" + uuid(), expectedCurrency: "BRL", openingCashCents: 0 }).expect(201);
    await http("post", "pos/sales").send({ entryKey: "sale-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cable.id, quantity: 1 }], payments: [{ method: "PIX", amountCents: 1000 }] }).expect(201);
    const counter = await db.shipment.findFirstOrThrow({ where: { orgId: org, salesOrder: { channel: "POS" } } });
    const after = await service.shipments(org, { page: 1 } as any);
    expect(after.total).toBe(all.total);
    expect(after.items.map((item) => item.id)).not.toContain(counter.id);
    await http("get", `shipping/shipments/${counter.id}`).expect(404);
    await http("patch", `shipping/shipments/${counter.id}`).send({ carrier: "X", trackingCode: "", expectedCarrier: null, expectedTrackingCode: null }).expect(404);
  });
});
