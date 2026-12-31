import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { SalesOrdersController, SalesOrdersService } from "./sales-orders";
import { CommerceController } from "./commerce.controller";
import { CommerceService } from "./commerce.service";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { FinanceService } from "../finance/finance.service";
import { TimelineService } from "../timeline/timeline.service";
import { IdempotencyService } from "../common/idempotency/idempotency.service";
import { OutboxService } from "../outbox/outbox.service";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.SALES_ORDERS_TEST_DATABASE_URL === url ? describe : describe.skip)(
  "Sales orders with isolated PostgreSQL (ECOM-07/15)",
  () => {
    let app: any, db: PrismaClient;
    const org = uuid(),
      foreign = uuid(),
      actor = uuid();
    let customer: any, foreignCustomer: any, serviceOrder: any;
    const products: Record<string, any> = {};
    const api = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
      request(app.getHttpServer())
        [method]("/commerce/" + path)
        .set("x-test-actor", actor)
        .set("x-test-org", tenant)
        .set("x-test-role", role);
    const stock = async (id: string) =>
      db.inventoryProduct.findUniqueOrThrow({
        where: { id },
        select: { onHand: true, reservedQuantity: true },
      });
    const order = (lines: any[], extra: Record<string, unknown> = {}) => ({
      entryKey: "so-" + uuid(),
      expectedCurrency: "BRL",
      lines,
      ...extra,
    });

    beforeAll(async () => {
      db = new PrismaClient({ datasources: { db: { url } } });
      await db.$connect();
      await db.organization.createMany({
        data: [
          { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
          { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
        ],
      });
      await db.user.create({
        data: { id: actor, orgId: org, email: actor + "@example.test", role: "ADMIN", active: true },
      });
      customer = await db.customer.create({ data: { orgId: org, name: "Cliente A", phone: "11999990001" } });
      foreignCustomer = await db.customer.create({
        data: { orgId: foreign, name: "Cliente B", phone: "11999990001" },
      });
      serviceOrder = await db.serviceOrder.create({
        data: { orgId: org, customerId: customer.id, title: "Serviço", status: "IN_PROGRESS" },
      });
      const make = (sku: string, onHand: number, saleCents: number, costCents: number, orgId = org) =>
        db.inventoryProduct.create({
          data: { orgId, sku, name: sku, onHand, saleCents, costCents, currency: "BRL" },
        });
      products.last = await make("ULTIMA", 1, 5000, 3000);
      products.cable = await make("CABO", 10, 1000, 400);
      products.plug = await make("PLUGUE", 3, 500, 100);
      products.foreign = await make("ESTRANGEIRO", 50, 100, 10, foreign);
      products.kit = await db.inventoryProduct.create({
        data: {
          orgId: org, sku: "KIT-INSTALACAO", name: "Kit instalação", kind: "KIT", saleCents: 2000, currency: "BRL",
          kitComponents: {
            create: [
              { componentId: products.cable.id, quantity: 2 },
              { componentId: products.plug.id, quantity: 1 },
            ],
          },
        },
      });
      // Real financial authority (idempotency, timeline, outbox); external channels stubbed.
      const context = { requestId: null, correlationId: null, userId: null, orgId: null } as any;
      const metrics = { increment: () => undefined } as any;
      const finance = new FinanceService(
        db as any,
        { enqueueMessage: async () => ({ created: false, message: { id: uuid() } }) } as any,
        new TimelineService(db as any, {} as any, { dispatchTimelineEvent: async () => undefined } as any),
        { track: async () => undefined } as any,
        context,
        new IdempotencyService(db as any, context, metrics),
        metrics,
        {} as any,
        new OutboxService(context),
      );
      const module = await Test.createTestingModule({
        controllers: [SalesOrdersController, CommerceController],
        providers: [
          SalesOrdersService,
          CommerceService,
          { provide: PrismaService, useValue: db },
          { provide: FinanceService, useValue: finance },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({
          canActivate: (context: any) => {
            const req = context.switchToHttp().getRequest();
            if (!req.headers["x-test-actor"]) throw new UnauthorizedException();
            req.user = {
              sub: req.headers["x-test-actor"],
              orgId: req.headers["x-test-org"],
              role: req.headers["x-test-role"],
            };
            return true;
          },
        })
        .compile();
      app = module.createNestApplication();
      app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
      await app.init();
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        const where = { orgId: { in: [org, foreign] } };
        await db.auditEvent.deleteMany({ where });
        await db.operationalOutboxEvent.deleteMany({ where });
        await db.timelineEvent.deleteMany({ where });
        await db.idempotencyRecord.deleteMany({ where });
        await db.charge.deleteMany({ where });
        await db.stockMovement.deleteMany({ where });
        await db.stockReservation.deleteMany({ where });
        await db.shipmentLine.deleteMany({ where });
        await db.shipment.deleteMany({ where });
        await db.salesOrderLine.deleteMany({ where });
        await db.salesOrder.deleteMany({ where });
        await db.kitCompositionRevisionComponent.deleteMany({ where });
        await db.kitCompositionRevision.deleteMany({ where });
        await db.inventoryKitComponent.deleteMany({ where });
        await db.inventoryProduct.deleteMany({ where });
        await db.serviceOrder.deleteMany({ where });
        await db.customer.deleteMany({ where });
        await db.user.deleteMany({ where });
        await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
        await db.$disconnect();
      }
    });

    it("requires authentication and ADMIN role, and rejects client-provided organization", async () => {
      await request(app.getHttpServer()).get("/commerce/sales-orders").expect(401);
      for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
        await api("get", "sales-orders", role).expect(403);
        await api("post", "sales-orders", role).send(order([{ productId: products.cable.id, quantity: 1 }])).expect(403);
      }
      await api("post", "sales-orders")
        .send({ ...order([{ productId: products.cable.id, quantity: 1 }]), orgId: foreign })
        .expect(400);
    });

    it("isolates tenants: foreign products, customers and orders are not reachable", async () => {
      await api("post", "sales-orders").send(order([{ productId: products.foreign.id, quantity: 1 }])).expect(400);
      await api("post", "sales-orders")
        .send(order([{ productId: products.cable.id, quantity: 1 }], { customerId: foreignCustomer.id }))
        .expect(404);
      const created = (await api("post", "sales-orders").send(order([{ productId: products.cable.id, quantity: 1 }])).expect(201)).body;
      await api("get", `sales-orders/${created.id}`, "ADMIN", foreign).expect(404);
      await api("post", `sales-orders/${created.id}/fulfill`, "ADMIN", foreign).expect(404);
      await api("post", `sales-orders/${created.id}/cancel`, "ADMIN", foreign).send({ reason: "teste" }).expect(404);
      expect((await api("get", "sales-orders", "ADMIN", foreign).expect(200)).body.total).toBe(0);
      await api("post", `sales-orders/${created.id}/cancel`).send({ reason: "limpeza" }).expect(201);
      expect(await stock(products.cable.id)).toEqual({ onHand: 10, reservedQuantity: 0 });
    });

    it("computes totals on the server and replays the same entry key without duplicating reservations", async () => {
      const body = order(
        [
          { productId: products.cable.id, quantity: 2, unitPriceCents: 900 },
          { productId: products.plug.id, quantity: 1 },
        ],
        { customerId: customer.id, discountCents: 300, shippingCents: 1500, notes: " Entregar à tarde " },
      );
      const [a, b] = await Promise.all([
        api("post", "sales-orders").send(body),
        api("post", "sales-orders").send(body),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(a.body.id).toBe(b.body.id);
      expect(a.body).toMatchObject({
        status: "OPEN", subtotalCents: 2300, discountCents: 300, shippingCents: 1500, totalCents: 3500,
        notes: "Entregar à tarde", currency: "BRL",
      });
      expect(await db.stockReservation.count({ where: { salesOrderId: a.body.id } })).toBe(2);
      expect(await stock(products.cable.id)).toEqual({ onHand: 10, reservedQuantity: 2 });
      await api("post", "sales-orders")
        .send({ ...body, lines: [{ productId: products.cable.id, quantity: 3, unitPriceCents: 900 }] })
        .expect(409);
      await api("post", `sales-orders/${a.body.id}/cancel`).send({ reason: "teste" }).expect(201);
    });

    it("rejects invalid money and quantities", async () => {
      await api("post", "sales-orders").send(order([{ productId: products.cable.id, quantity: 0 }])).expect(400);
      await api("post", "sales-orders").send(order([{ productId: products.cable.id, quantity: 1, unitPriceCents: -1 }])).expect(400);
      await api("post", "sales-orders")
        .send(order([{ productId: products.cable.id, quantity: 1 }], { discountCents: 5000 }))
        .expect(400);
      await api("post", "sales-orders")
        .send(order([{ productId: products.cable.id, quantity: 1 }, { productId: products.cable.id, quantity: 1 }]))
        .expect(400);
      await api("post", "sales-orders")
        .send({ ...order([{ productId: products.cable.id, quantity: 1 }]), expectedCurrency: "USD" })
        .expect(409);
    });

    it("allocates the last unit at most once across two concurrent sales and a service-order reservation", async () => {
      const results = await Promise.all([
        api("post", "sales-orders").send(order([{ productId: products.last.id, quantity: 1 }])),
        api("post", "sales-orders").send(order([{ productId: products.last.id, quantity: 1 }])),
        api("post", "reservations").send({
          entryKey: "os-" + uuid(), productId: products.last.id, serviceOrderId: serviceOrder.id, quantity: 1,
        }),
      ]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(2);
      expect(await stock(products.last.id)).toEqual({ onHand: 1, reservedQuantity: 1 });
      // Clean up whichever allocation won.
      const winner = await db.stockReservation.findFirstOrThrow({
        where: { productId: products.last.id, releasedAt: null, consumedAt: null },
      });
      if (winner.salesOrderId) {
        await api("post", `sales-orders/${winner.salesOrderId}/cancel`).send({ reason: "teste" }).expect(201);
      } else {
        await api("post", `reservations/${winner.id}/release`).expect(201);
      }
      expect(await stock(products.last.id)).toEqual({ onHand: 1, reservedQuantity: 0 });
    });

    it("fails a kit order atomically when a component is short", async () => {
      // 4 kits need 8 cables (ok) and 4 plugs (only 3) → nothing is reserved.
      const before = await db.salesOrder.count({ where: { orgId: org } });
      const result = await api("post", "sales-orders")
        .send(order([{ productId: products.kit.id, quantity: 4 }, { productId: products.last.id, quantity: 1 }]))
        .expect(409);
      expect(result.body.message).toContain("PLUGUE");
      expect(await stock(products.cable.id)).toEqual({ onHand: 10, reservedQuantity: 0 });
      expect(await stock(products.plug.id)).toEqual({ onHand: 3, reservedQuantity: 0 });
      expect(await stock(products.last.id)).toEqual({ onHand: 1, reservedQuantity: 0 });
      expect(await db.salesOrder.count({ where: { orgId: org } })).toBe(before);
    });

    it("O.S. endpoints cannot release or consume sales-order reservations", async () => {
      const created = (await api("post", "sales-orders").send(order([{ productId: products.cable.id, quantity: 1 }])).expect(201)).body;
      const reservation = created.reservations[0];
      await api("post", `reservations/${reservation.id}/release`).expect(404);
      await api("post", `reservations/${reservation.id}/consume`).expect(404);
      expect(await stock(products.cable.id)).toEqual({ onHand: 10, reservedQuantity: 1 });
      await api("post", `sales-orders/${created.id}/cancel`).send({ reason: "teste" }).expect(201);
    });

    it("fulfills and cancels exactly once under concurrency", async () => {
      const kitOrder = (await api("post", "sales-orders")
        .send(order([{ productId: products.kit.id, quantity: 2, unitPriceCents: 2000 }], { customerId: customer.id }))
        .expect(201)).body;
      expect(await stock(products.cable.id)).toEqual({ onHand: 10, reservedQuantity: 4 });
      expect(await stock(products.plug.id)).toEqual({ onHand: 3, reservedQuantity: 2 });
      const fulfilled = await Promise.all([1, 2, 3].map(() => api("post", `sales-orders/${kitOrder.id}/fulfill`)));
      expect(fulfilled.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(fulfilled[0].body.status).toBe("FULFILLED");
      expect(await stock(products.cable.id)).toEqual({ onHand: 6, reservedQuantity: 0 });
      expect(await stock(products.plug.id)).toEqual({ onHand: 1, reservedQuantity: 0 });
      expect(await db.stockMovement.count({ where: { salesOrderId: kitOrder.id } })).toBe(2);
      await api("post", `sales-orders/${kitOrder.id}/cancel`).send({ reason: "tarde" }).expect(409);

      const toCancel = (await api("post", "sales-orders").send(order([{ productId: products.cable.id, quantity: 3 }])).expect(201)).body;
      const canceled = await Promise.all([1, 2, 3].map(() => api("post", `sales-orders/${toCancel.id}/cancel`).send({ reason: "desistiu" })));
      expect(canceled.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(await stock(products.cable.id)).toEqual({ onHand: 6, reservedQuantity: 0 });
      await api("post", `sales-orders/${toCancel.id}/fulfill`).expect(409);
      const detail = (await api("get", `sales-orders/${toCancel.id}`).expect(200)).body;
      expect(detail).toMatchObject({ status: "CANCELED", cancelReason: "desistiu" });
      expect(detail.reservations.every((r: any) => r.releasedAt && !r.consumedAt)).toBe(true);
    });

    it("classifies the ABC curve from fulfilled orders only, in the organization month", async () => {
      // Orders already fulfilled above: 2 kits (R$ 40,00). Add CABO and ULTIMA sales.
      const cableSale = (await api("post", "sales-orders").send(order([{ productId: products.cable.id, quantity: 1, unitPriceCents: 1000 }])).expect(201)).body;
      await api("post", `sales-orders/${cableSale.id}/fulfill`).expect(201);
      const lastSale = (await api("post", "sales-orders").send(order([{ productId: products.last.id, quantity: 1 }])).expect(201)).body;
      await api("post", `sales-orders/${lastSale.id}/fulfill`).expect(201);
      // Open order must not count.
      const open = (await api("post", "sales-orders").send(order([{ productId: products.plug.id, quantity: 1 }])).expect(201)).body;

      const abc = (await api("get", "sales-orders/abc").expect(200)).body;
      expect(abc).toMatchObject({ metric: "revenue", currency: "BRL", total: 5000 + 4000 + 1000, thresholds: { aPct: 80, bPct: 95 } });
      expect(abc.rows.map((r: any) => [r.sku, r.abcClass])).toEqual([
        ["ULTIMA", "A"],
        ["KIT-INSTALACAO", "A"],
        ["CABO", "B"],
      ]);
      const margin = (await api("get", "sales-orders/abc?metric=margin").expect(200)).body;
      const ultima = margin.rows.find((r: any) => r.sku === "ULTIMA");
      expect(ultima.value).toBe(2000);
      await api("get", "sales-orders/abc?aPct=90&bPct=80").expect(400);
      const exported = (await api("get", "sales-orders/abc/export").expect(200)).body;
      expect(exported.filename).toMatch(/^curva-abc-\d{4}-\d{2}-revenue\.csv$/);
      const rows = exported.csv.replace(/^\uFEFF/, "").trim().split("\r\n");
      expect(rows[0]).toBe("posicao;classe;sku;produto;quantidade_liquida;faturamento_liquido;margem;participacao_pct;acumulado_pct;margem_completa;faturamento_custo_desconhecido");
      expect(rows[1]).toBe("1;A;ULTIMA;ULTIMA;1;50,00;20,00;50,00;50,00;sim;0,00");
      expect(rows).toHaveLength(4);
      for (const role of ["MANAGER", "STAFF", "VIEWER"]) await api("get", "sales-orders/abc/export", role).expect(403);
      expect((await api("get", "sales-orders/abc/export", "ADMIN", foreign).expect(200)).body.csv.trim().split("\r\n")).toHaveLength(1);
      await api("get", "sales-orders/abc?month=2026-13").expect(400);
      expect((await api("get", "sales-orders/abc", "ADMIN", foreign).expect(200)).body.rows).toEqual([]);
      await api("post", `sales-orders/${open.id}/cancel`).send({ reason: "teste" }).expect(201);
      const list = (await api("get", "sales-orders?status=FULFILLED").expect(200)).body;
      expect(list.items.every((i: any) => i.status === "FULFILLED")).toBe(true);
      await api("get", "sales-orders?status=BOGUS").expect(400);
    });
  
    it("generates at most one active charge per sales order through the financial authority (ECOM-13)", async () => {
      const due = "2026-12-15T12:00:00.000Z";
      const anonymous = (await api("post", "sales-orders").send(order([{ productId: products.cable.id, quantity: 1 }])).expect(201)).body;
      await api("post", `sales-orders/${anonymous.id}/charge`).send({ entryKey: "charge-" + uuid(), dueDate: due }).expect(400);
      await api("post", `sales-orders/${anonymous.id}/cancel`).send({ reason: "teste" }).expect(201);
      await api("post", `sales-orders/${anonymous.id}/charge`).send({ entryKey: "charge-" + uuid(), dueDate: due }).expect(400);

      const sale = (await api("post", "sales-orders")
        .send(order([{ productId: products.cable.id, quantity: 2, unitPriceCents: 1000 }], { customerId: customer.id, shippingCents: 700 }))
        .expect(201)).body;
      for (const role of ["MANAGER", "STAFF", "VIEWER"])
        await api("post", `sales-orders/${sale.id}/charge`, role).send({ entryKey: "charge-" + uuid(), dueDate: due }).expect(403);
      await api("post", `sales-orders/${sale.id}/charge`, "ADMIN", foreign).send({ entryKey: "charge-" + uuid(), dueDate: due }).expect(404);
      // Same key replays; different keys race against the active-charge guard.
      const sameKey = { entryKey: "charge-same-" + uuid(), dueDate: due };
      const results = await Promise.all([
        api("post", `sales-orders/${sale.id}/charge`).send(sameKey),
        api("post", `sales-orders/${sale.id}/charge`).send(sameKey),
        api("post", `sales-orders/${sale.id}/charge`).send({ entryKey: "charge-other-" + uuid(), dueDate: due }),
        api("post", `sales-orders/${sale.id}/charge`).send({ entryKey: "charge-third-" + uuid(), dueDate: due }),
      ]);
      expect(results.filter((r) => r.status >= 500)).toHaveLength(0);
      const charges = await db.charge.findMany({ where: { salesOrderId: sale.id } });
      expect(charges).toHaveLength(1);
      expect(charges[0]).toMatchObject({ orgId: org, customerId: customer.id, amountCents: 2700, currency: "BRL", status: "PENDING" });
      const detail = (await api("get", `sales-orders/${sale.id}`).expect(200)).body;
      expect(detail.charges).toHaveLength(1);
      expect(await db.operationalOutboxEvent.count({ where: { orgId: org, aggregateId: charges[0].id } })).toBe(1);
      // A charged order cannot be cancelled until the charge is cancelled; then it can be re-billed once.
      await api("post", `sales-orders/${sale.id}/cancel`).send({ reason: "desistiu" }).expect(409);
      await db.charge.update({ where: { id: charges[0].id }, data: { status: "CANCELED", canceledAt: new Date() } });
      await api("post", `sales-orders/${sale.id}/charge`).send({ entryKey: "charge-new-" + uuid(), dueDate: due }).expect(201);
      expect(await db.charge.count({ where: { salesOrderId: sale.id, status: { not: "CANCELED" } } })).toBe(1);
      // Database guard independent of the service.
      await expect(
        db.charge.create({
          data: { orgId: org, customerId: customer.id, salesOrderId: sale.id, amountCents: 1, dueDate: new Date(due) },
        }),
      ).rejects.toMatchObject({ code: "P2002" });
    });
  },
);
