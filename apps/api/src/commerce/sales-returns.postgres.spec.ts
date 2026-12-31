import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { returnCreditCents } from "./order-credits";
import { SalesOrdersController, SalesOrdersService } from "./sales-orders";
import { PrismaService } from "../prisma/prisma.service";
import { FinanceService } from "../finance/finance.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("returnCreditCents", () => {
  it("allocates the order discount proportionally and rounds down", () => {
    expect(returnCreditCents(1000, 2, 3000, 0)).toBe(2000);
    expect(returnCreditCents(1000, 1, 3000, 1000)).toBe(666); // 1000 × 2000/3000 = 666.67
    expect(returnCreditCents(1000, 3, 3000, 3000)).toBe(0);
    expect(returnCreditCents(2147483647, 1000000, 2147483647, 0)).toBe(2147483647 * 1000000);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.RETURNS_SALES_TEST_DATABASE_URL === url ? describe : describe.skip)(
  "Sales returns with isolated PostgreSQL (ECOM-12)",
  () => {
    let app: any, db: PrismaClient;
    const org = uuid(),
      foreign = uuid(),
      actor = uuid();
    const products: Record<string, any> = {};
    const api = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
      request(app.getHttpServer())
        [method]("/commerce/" + path)
        .set("x-test-actor", actor)
        .set("x-test-org", tenant)
        .set("x-test-role", role);
    const onHand = async (id: string) =>
      (await db.inventoryProduct.findUniqueOrThrow({ where: { id }, select: { onHand: true } })).onHand;
    const shippedOrder = async (lines: Array<[string, number, number]>, discountCents = 0) => {
      const created = (await api("post", "sales-orders")
        .send({
          entryKey: "so-" + uuid(),
          expectedCurrency: "BRL",
          discountCents,
          lines: lines.map(([key, quantity, unitPriceCents]) => ({ productId: products[key].id, quantity, unitPriceCents })),
        })
        .expect(201)).body;
      return (await api("post", `sales-orders/${created.id}/fulfill`).expect(201)).body;
    };
    const lineOf = (order: any, sku: string) => order.lines.find((l: any) => l.sku === sku).id;

    beforeAll(async () => {
      db = new PrismaClient({ datasources: { db: { url } } });
      await db.$connect();
      await db.organization.createMany({
        data: [
          { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
          { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
        ],
      });
      const make = (sku: string, stock: number, costCents = 100) =>
        db.inventoryProduct.create({ data: { orgId: org, sku, name: sku, onHand: stock, saleCents: 1000, costCents, currency: "BRL" } });
      products.cable = await make("CABO", 20);
      products.plug = await make("PLUGUE", 20);
      products.kit = await db.inventoryProduct.create({
        data: {
          orgId: org, sku: "KIT", name: "Kit", kind: "KIT", saleCents: 3000, currency: "BRL",
          kitComponents: { create: [{ componentId: products.cable.id, quantity: 2 }, { componentId: products.plug.id, quantity: 1 }] },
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
    });

    afterAll(async () => {
      await app?.close();
      if (db) {
        const where = { orgId: { in: [org, foreign] } };
        await db.auditEvent.deleteMany({ where });
        await db.stockMovement.deleteMany({ where });
        await db.salesReturnLine.deleteMany({ where });
        await db.salesReturn.deleteMany({ where });
        await db.stockReservation.deleteMany({ where });
        await db.shipmentLine.deleteMany({ where });
        await db.shipment.deleteMany({ where });
        await db.salesOrderLine.deleteMany({ where });
        await db.salesOrder.deleteMany({ where });
        await db.kitCompositionRevisionComponent.deleteMany({ where });
        await db.kitCompositionRevision.deleteMany({ where });
        await db.inventoryKitComponent.deleteMany({ where });
        await db.inventoryProduct.deleteMany({ where });
        await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
        await db.$disconnect();
      }
    });

    it("only accepts returns of shipped orders, for the same tenant and ADMIN role", async () => {
      const open = (await api("post", "sales-orders")
        .send({ entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: products.cable.id, quantity: 1 }] })
        .expect(201)).body;
      const body = { entryKey: "rt-" + uuid(), reason: "Cliente devolveu", lines: [{ orderLineId: open.lines[0].id, quantity: 1, condition: "SELLABLE" }] };
      await api("post", `sales-orders/${open.id}/returns`).send(body).expect(409);
      await api("post", `sales-orders/${open.id}/cancel`).send({ reason: "teste" }).expect(201);
      const shipped = await shippedOrder([["cable", 2, 1000]]);
      const valid = { ...body, lines: [{ orderLineId: lineOf(shipped, "CABO"), quantity: 1, condition: "SELLABLE" }] };
      for (const role of ["MANAGER", "STAFF", "VIEWER"]) await api("post", `sales-orders/${shipped.id}/returns`, role).send(valid).expect(403);
      await api("post", `sales-orders/${shipped.id}/returns`, "ADMIN", foreign).send(valid).expect(404);
      await api("post", `sales-orders/${shipped.id}/returns`).send({ ...valid, lines: [{ ...valid.lines[0], condition: "LOST" }] }).expect(400);
      await api("post", `sales-orders/${shipped.id}/returns`).send({ ...valid, lines: [{ ...valid.lines[0], orderLineId: open.lines[0].id }] }).expect(400);
      await api("post", `sales-orders/${shipped.id}/returns`).send({ ...valid, orgId: foreign }).expect(400);
    });

    it("restocks only sellable units, never more than sold, idempotently and under concurrency", async () => {
      const before = { cable: await onHand(products.cable.id), plug: await onHand(products.plug.id) };
      // 3 cables at R$ 10 + 1 kit (2 cables + 1 plug) at R$ 30; discount R$ 6 of R$ 60.
      const order = await shippedOrder([["cable", 3, 1000], ["kit", 1, 3000]], 600);
      expect(await onHand(products.cable.id)).toBe(before.cable - 5);
      expect(await onHand(products.plug.id)).toBe(before.plug - 1);
      const cableLine = lineOf(order, "CABO");
      const kitLine = lineOf(order, "KIT");
      const body = {
        entryKey: "rt-" + uuid(),
        reason: "Troca por defeito",
        lines: [
          { orderLineId: cableLine, quantity: 1, condition: "SELLABLE" },
          { orderLineId: cableLine, quantity: 1, condition: "DAMAGED" },
          { orderLineId: kitLine, quantity: 1, condition: "SELLABLE" },
        ],
      };
      const replays = await Promise.all([1, 2, 3].map(() => api("post", `sales-orders/${order.id}/returns`).send(body)));
      expect(replays.map((r) => r.status)).toEqual([201, 201, 201]);
      const detail = replays[0].body;
      expect(detail.returns).toHaveLength(1);
      // Credits: 1000×0.9 + 1000×0.9 + 3000×0.9 = 4500.
      expect(detail.returns[0]).toMatchObject({ creditCents: 4500, currency: "BRL" });
      expect(detail.lines.find((l: any) => l.sku === "CABO").returnedQuantity).toBe(2);
      // Sellable cable (1) + kit components (2 cables, 1 plug); the damaged cable goes to the damaged bucket only.
      expect(await onHand(products.cable.id)).toBe(before.cable - 5 + 3);
      const cable = await db.inventoryProduct.findUniqueOrThrow({ where: { id: products.cable.id } });
      expect(cable.damagedQuantity).toBe(1);
      expect(
        await db.stockMovement.count({ where: { salesReturnId: detail.returns[0].id, bucket: "DAMAGED", direction: "IN", quantity: 1 } }),
      ).toBe(1);
      expect(await onHand(products.plug.id)).toBe(before.plug - 1 + 1);
      await api("post", `sales-orders/${order.id}/returns`).send({ ...body, reason: "Outro motivo" }).expect(409);
      // Only 1 cable remains returnable: three concurrent attempts → exactly one succeeds.
      const race = await Promise.all(
        [1, 2, 3].map(() =>
          api("post", `sales-orders/${order.id}/returns`).send({
            entryKey: "rt-" + uuid(),
            reason: "Corrida",
            lines: [{ orderLineId: cableLine, quantity: 1, condition: "SELLABLE" }],
          }),
        ),
      );
      expect(race.filter((r) => r.status === 201)).toHaveLength(1);
      expect(race.filter((r) => r.status === 409)).toHaveLength(2);
      expect(await onHand(products.cable.id)).toBe(before.cable - 5 + 4);
      // Over-return of the kit is refused atomically.
      await api("post", `sales-orders/${order.id}/returns`)
        .send({ entryKey: "rt-" + uuid(), reason: "Excesso", lines: [{ orderLineId: kitLine, quantity: 1, condition: "SELLABLE" }] })
        .expect(409);
      expect(await db.salesReturn.count({ where: { salesOrderId: order.id } })).toBe(2);
      await expect(db.salesOrderLine.update({ where: { id: kitLine }, data: { returnedQuantity: 2 } })).rejects.toThrow();
      // Returned sale cannot be cancelled.
      await api("post", `sales-orders/${order.id}/cancel`).send({ reason: "teste" }).expect(409);
    });

    it("nets returns in the ABC curve of the sale month", async () => {
      const abc = (await api("get", "sales-orders/abc").expect(200)).body;
      const cable = abc.rows.find((r: any) => r.sku === "CABO");
      const kit = abc.rows.find((r: any) => r.sku === "KIT");
      // Shipped cables: 2 (first test) + 3; returned 3 (sellable, damaged, race winner) → net 2.
      expect(cable.quantity).toBe(2);
      expect(cable.revenueCents).toBe(2000);
      // Kit fully returned: zero contribution, no class.
      expect(kit).toMatchObject({ quantity: 0, value: 0, abcClass: null });
    });
  },
);
