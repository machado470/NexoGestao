import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { SalesOrdersController, SalesOrdersService } from "./sales-orders";
import { PrismaService } from "../prisma/prisma.service";
import { FinanceService } from "../finance/finance.service";
import { CommercialInsightsService } from "./commercial-insights";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.SHIPMENTS_TEST_DATABASE_URL === url ? describe : describe.skip)("Partial shipments with isolated PostgreSQL (ECOM-11)", () => {
  let app: any, db: PrismaClient;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  let order: any;
  const api = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer())[method]("/commerce/sales-orders/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const line = (sku: string) => order.lines.find((l: any) => l.sku === sku).id;
  const balance = (id: string) => db.inventoryProduct.findUniqueOrThrow({ where: { id }, select: { onHand: true, reservedQuantity: true } });
  /** Sum of active reservations must equal the product reserved counter (single stock authority). */
  const assertReservationInvariant = async () => {
    for (const product of [p.cable, p.plug]) {
      const active = await db.stockReservation.aggregate({ where: { orgId: org, productId: product.id, releasedAt: null, consumedAt: null }, _sum: { quantity: true } });
      expect(active._sum.quantity ?? 0).toBe((await balance(product.id)).reservedQuantity);
    }
  };
  const shipment = (lines: Array<[string, number]>, extra: Record<string, unknown> = {}) => ({
    entryKey: "shp-" + uuid(),
    lines: lines.map(([sku, quantity]) => ({ orderLineId: line(sku), quantity })),
    ...extra,
  });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [
        { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
        { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
      ],
    });
    p.cable = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO", name: "Cabo", currency: "BRL", onHand: 20, saleCents: 1000, barcode: "7890000000001" } });
    p.plug = await db.inventoryProduct.create({ data: { orgId: org, sku: "PLUGUE", name: "Plugue", currency: "BRL", onHand: 10, saleCents: 500 } });
    p.kit = await db.inventoryProduct.create({
      data: {
        orgId: org, sku: "KIT", name: "Kit", kind: "KIT", currency: "BRL", saleCents: 2500,
        kitComponents: { create: [{ componentId: p.cable.id, quantity: 2 }, { componentId: p.plug.id, quantity: 1 }] },
      },
    });
    const module = await Test.createTestingModule({
      controllers: [SalesOrdersController],
      providers: [SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
    // 5 cables + 2 kits (4 cables + 2 plugs) → 9 cables and 2 plugs reserved.
    order = (await api("post", "")
      .send({ entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.cable.id, quantity: 5 }, { productId: p.kit.id, quantity: 2 }] })
      .expect(201)).body;
  });

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    await db.auditEvent.deleteMany({ where });
    await db.stockMovement.deleteMany({ where });
    await db.salesReturnLine.deleteMany({ where });
    await db.salesReturn.deleteMany({ where });
    await db.shipmentLine.deleteMany({ where });
    await db.shipment.deleteMany({ where });
    await db.stockReservation.deleteMany({ where });
    await db.salesOrderLine.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.kitCompositionRevisionComponent.deleteMany({ where });
    await db.kitCompositionRevision.deleteMany({ where });
    await db.inventoryKitComponent.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("guards roles and tenants and validates lines", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
      await api("post", `${order.id}/shipments`, role).send(shipment([["CABO", 1]])).expect(403);
      await api("get", "picking-queue?page=1", role).expect(403);
    }
    await api("post", `${order.id}/shipments`, "ADMIN", foreign).send(shipment([["CABO", 1]])).expect(404);
    expect((await api("get", "picking-queue?page=1", "ADMIN", foreign).expect(200)).body).toEqual({ items: [], total: 0, page: 1, pages: 1, summary: { orders: 0, partiallyShipped: 0, pendingUnits: 0 } });
    await api("post", `${order.id}/shipments`).send({ ...shipment([["CABO", 1]]), lines: [{ orderLineId: uuid(), quantity: 1 }] }).expect(400);
    await api("post", `${order.id}/shipments`).send(shipment([["CABO", 0]])).expect(400);
    await api("post", `${order.id}/shipments`).send({ ...shipment([["CABO", 1]]), orgId: foreign }).expect(400);
    await api("post", `${order.id}/shipments`).send(shipment([["CABO", 1], ["CABO", 1]])).expect(400);
    expect(await balance(p.cable.id)).toEqual({ onHand: 20, reservedQuantity: 9 });
  });

  it("ships partially, splitting reservations, idempotently and atomically", async () => {
    const body = shipment([["CABO", 2]], { carrier: "Transportadora fictícia", trackingCode: "BR123" });
    const replays = await Promise.all([1, 2, 3].map(() => api("post", `${order.id}/shipments`).send(body)));
    expect(replays.map((r) => r.status)).toEqual([201, 201, 201]);
    const detail = replays[0].body;
    expect(detail.status).toBe("OPEN");
    expect(detail.shipments).toHaveLength(1);
    expect(detail.shipments[0]).toMatchObject({ carrier: "Transportadora fictícia", trackingCode: "BR123" });
    expect(detail.lines.find((l: any) => l.sku === "CABO").shippedQuantity).toBe(2);
    expect(await balance(p.cable.id)).toEqual({ onHand: 18, reservedQuantity: 7 });
    expect(await db.stockMovement.count({ where: { shipmentId: detail.shipments[0].id, direction: "OUT", quantity: 2 } })).toBe(1);
    await assertReservationInvariant();
    // Same key with other content → 409.
    await api("post", `${order.id}/shipments`).send({ ...body, lines: [{ orderLineId: line("CABO"), quantity: 1 }] }).expect(409);
    // A shipment where one line exceeds the pending units changes nothing.
    await api("post", `${order.id}/shipments`).send(shipment([["KIT", 1], ["CABO", 4]])).expect(409);
    expect(await balance(p.cable.id)).toEqual({ onHand: 18, reservedQuantity: 7 });
    await assertReservationInvariant();
    // Three concurrent shipments of 2 cables for 3 pending → exactly one succeeds.
    const race = await Promise.all([1, 2, 3].map(() => api("post", `${order.id}/shipments`).send(shipment([["CABO", 2]]))));
    expect(race.filter((r) => r.status === 201)).toHaveLength(1);
    expect(race.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await balance(p.cable.id)).toEqual({ onHand: 16, reservedQuantity: 5 });
    await assertReservationInvariant();
    // One kit consumes its components (2 cables + 1 plug).
    await api("post", `${order.id}/shipments`).send(shipment([["KIT", 1]])).expect(201);
    expect(await balance(p.cable.id)).toEqual({ onHand: 14, reservedQuantity: 3 });
    expect(await balance(p.plug.id)).toEqual({ onHand: 9, reservedQuantity: 1 });
    await assertReservationInvariant();
  });

  it("lists pending units in the picking queue and protects cancel and returns", async () => {
    const queue = (await api("get", "picking-queue?page=1").expect(200)).body.items;
    // A Web de produção (c721fe0) chama sem página e lê uma lista simples.
    expect((await api("get", "picking-queue").expect(200)).body).toEqual(queue);
    const entry = queue.find((o: any) => o.id === order.id);
    expect(entry.partiallyShipped).toBe(true);
    expect(entry.lines.map((l: any) => [l.sku, l.pending, l.barcode])).toEqual([["CABO", 1, "7890000000001"], ["KIT", 1, null]]);
    // Cancel is refused after any shipment; returns are limited to shipped units.
    await api("post", `${order.id}/cancel`).send({ reason: "desistiu" }).expect(409);
    await api("post", `${order.id}/returns`)
      .send({ entryKey: "rt-" + uuid(), reason: "excesso", lines: [{ orderLineId: line("CABO"), quantity: 5, condition: "SELLABLE" }] })
      .expect(409);
    await api("post", `${order.id}/returns`)
      .send({ entryKey: "rt-" + uuid(), reason: "sobra", lines: [{ orderLineId: line("CABO"), quantity: 1, condition: "SELLABLE" }] })
      .expect(201);
    expect(await balance(p.cable.id)).toEqual({ onHand: 15, reservedQuantity: 3 });
  });

  it("ships the remainder through the same path and closes the order", async () => {
    const twice = await Promise.all([1, 2].map(() => api("post", `${order.id}/fulfill`)));
    expect(twice.map((r) => r.status)).toEqual([201, 201]);
    const detail = twice[0].body;
    expect(detail.status).toBe("FULFILLED");
    expect(detail.lines.every((l: any) => l.shippedQuantity === l.quantity)).toBe(true);
    expect(detail.shipments).toHaveLength(4);
    expect(await balance(p.cable.id)).toEqual({ onHand: 12, reservedQuantity: 0 });
    expect(await balance(p.plug.id)).toEqual({ onHand: 8, reservedQuantity: 0 });
    await assertReservationInvariant();
    // Every reserved unit was consumed exactly once: consumed reservations = shipped units by product.
    const consumed = await db.stockReservation.aggregate({ where: { orgId: org, salesOrderId: order.id, productId: p.cable.id, consumedAt: { not: null } }, _sum: { quantity: true } });
    expect(consumed._sum.quantity).toBe(9);
    await api("post", `${order.id}/shipments`).send(shipment([["CABO", 1]])).expect(409);
    expect((await api("get", "picking-queue?page=1").expect(200)).body.items.find((o: any) => o.id === order.id)).toBeUndefined();
    await expect(db.salesOrderLine.update({ where: { id: line("CABO") }, data: { shippedQuantity: 6 } })).rejects.toThrow();
    // ECOM-16 keeps shipments apart from completed orders: 4 shipments, 2 + 2 + 1 kit + (1 cable + 1 kit) = 7 units.
    const insights = await new CommercialInsightsService(db as any, new SalesOrdersService(db as any, {} as any)).insights(org);
    expect(insights.shipments).toEqual({ shipments: 4, units: 7 });
    expect(insights.shipped.orders).toBe(1);
  });
});
