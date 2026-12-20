import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { StockAdjustmentsController, StockAdjustmentsService } from "./stock-adjustments";
import { CommerceController } from "./commerce.controller";
import { CommerceService } from "./commerce.service";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.STOCK_ADJUSTMENTS_TEST_DATABASE_URL === url ? describe : describe.skip)(
  "Stock adjustments and damaged stock with isolated PostgreSQL (ECOM-04)",
  () => {
    let app: any, db: PrismaClient;
    const org = uuid(), foreign = uuid(), actor = uuid();
    const products: Record<string, any> = {};
    let serviceOrder: any;
    const api = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
      request(app.getHttpServer())
        [method]("/commerce/" + path)
        .set("x-test-actor", actor)
        .set("x-test-org", tenant)
        .set("x-test-role", role);
    const balance = (id: string) =>
      db.inventoryProduct.findUniqueOrThrow({
        where: { id },
        select: { onHand: true, reservedQuantity: true, damagedQuantity: true },
      });
    const key = () => "adj-" + uuid();

    beforeAll(async () => {
      db = new PrismaClient({ datasources: { db: { url } } });
      await db.organization.createMany({
        data: [
          { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
          { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
        ],
      });
      await db.user.create({ data: { id: actor, orgId: org, email: actor + "@example.test", role: "ADMIN", active: true } });
      const make = (sku: string, onHand: number, orgId = org, kind: any = "SIMPLE") =>
        db.inventoryProduct.create({ data: { orgId, sku, name: sku, onHand, currency: "BRL", kind } });
      products.cable = await make("CABO", 10);
      products.plug = await make("PLUGUE", 5);
      products.kit = await make("KIT", 0, org, "KIT");
      products.foreign = await make("ALHEIO", 7, foreign);
      const customer = await db.customer.create({ data: { orgId: org, name: "Cliente", phone: "11900000003" } });
      serviceOrder = await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: "O.S.", status: "IN_PROGRESS" } });
      const module = await Test.createTestingModule({
        controllers: [StockAdjustmentsController, CommerceController],
        providers: [StockAdjustmentsService, CommerceService, { provide: PrismaService, useValue: db }],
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
      // 3 cables reserved for a service order.
      await api("post", "reservations")
        .send({ entryKey: "res-" + uuid(), productId: products.cable.id, serviceOrderId: serviceOrder.id, quantity: 3 })
        .expect(201);
    });

    afterAll(async () => {
      await app?.close();
      const where = { orgId: { in: [org, foreign] } };
      await db.stockMovement.deleteMany({ where });
      await db.stockReservation.deleteMany({ where });
      await db.stockAdjustmentLine.deleteMany({ where });
      await db.stockAdjustment.deleteMany({ where });
      await db.inventoryProduct.deleteMany({ where });
      await db.serviceOrder.deleteMany({ where });
      await db.customer.deleteMany({ where });
      await db.user.deleteMany({ where });
      await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
      await db.$disconnect();
    });

    it("guards roles, authentication and tenants", async () => {
      await request(app.getHttpServer()).get("/commerce/stock-adjustments").expect(401);
      const body = { entryKey: key(), reason: "Inventário", lines: [{ productId: products.cable.id, expectedSellable: 10, countedSellable: 9 }] };
      for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
        await api("post", "stock-counts", role).send(body).expect(403);
        await api("get", "stock-adjustments", role).expect(403);
      }
      await api("post", "stock-counts", "ADMIN", foreign).send(body).expect(404);
      await api("post", "stock-counts").send({ ...body, lines: [{ productId: products.foreign.id, expectedSellable: 7, countedSellable: 1 }] }).expect(404);
      await api("post", "stock-counts").send({ ...body, lines: [{ productId: products.kit.id, expectedSellable: 0, countedSellable: 1 }] }).expect(404);
      await api("post", "stock-counts").send({ ...body, orgId: foreign }).expect(400);
      expect(await balance(products.foreign.id)).toMatchObject({ onHand: 7 });
      expect((await api("get", "stock-adjustments", "ADMIN", foreign).expect(200)).body).toEqual([]);
    });

    it("counts idempotently, with optimistic concurrency, never below reserved units", async () => {
      // Counting fewer than the 3 reserved units is refused; nothing changes.
      await api("post", "stock-counts")
        .send({ entryKey: key(), reason: "Inventário", lines: [{ productId: products.cable.id, expectedSellable: 10, countedSellable: 2 }] })
        .expect(409);
      expect(await balance(products.cable.id)).toEqual({ onHand: 10, reservedQuantity: 3, damagedQuantity: 0 });
      // Stale expected balance → 409.
      await api("post", "stock-counts")
        .send({ entryKey: key(), reason: "Inventário", lines: [{ productId: products.cable.id, expectedSellable: 11, countedSellable: 9 }] })
        .expect(409);
      // Same key replayed concurrently → one adjustment, one movement.
      const body = { entryKey: key(), reason: "Inventário mensal", lines: [{ productId: products.cable.id, expectedSellable: 10, countedSellable: 8 }] };
      const replays = await Promise.all([1, 2, 3].map(() => api("post", "stock-counts").send(body)));
      expect(replays.map((r) => r.status)).toEqual([201, 201, 201]);
      expect(new Set(replays.map((r) => r.body.id)).size).toBe(1);
      expect(replays[0].body.lines).toEqual([
        expect.objectContaining({ productId: products.cable.id, bucket: "SELLABLE", previousQuantity: 10, newQuantity: 8 }),
      ]);
      expect(await db.stockMovement.count({ where: { stockAdjustmentId: replays[0].body.id } })).toBe(1);
      expect(await balance(products.cable.id)).toEqual({ onHand: 8, reservedQuantity: 3, damagedQuantity: 0 });
      // Same key, different content → 409.
      await api("post", "stock-counts").send({ ...body, lines: [{ ...body.lines[0], countedSellable: 7 }] }).expect(409);
      // Two different counts racing from the same observed balance: exactly one applies.
      const race = await Promise.all(
        [7, 9].map((counted) =>
          api("post", "stock-counts").send({ entryKey: key(), reason: "Corrida", lines: [{ productId: products.cable.id, expectedSellable: 8, countedSellable: counted }] }),
        ),
      );
      expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
      const after = await balance(products.cable.id);
      expect([7, 9]).toContain(after.onHand);
      // Count without difference is recorded without lines or movements.
      const same = (await api("post", "stock-counts")
        .send({ entryKey: key(), reason: "Conferência", lines: [{ productId: products.plug.id, expectedSellable: 5, countedSellable: 5 }] })
        .expect(201)).body;
      expect(same.lines).toEqual([]);
      // Multi-line count is atomic: one stale line rejects all.
      await api("post", "stock-counts")
        .send({
          entryKey: key(), reason: "Atômico",
          lines: [
            { productId: products.plug.id, expectedSellable: 5, countedSellable: 1 },
            { productId: products.cable.id, expectedSellable: 999, countedSellable: 5 },
          ],
        })
        .expect(409);
      expect((await balance(products.plug.id)).onHand).toBe(5);
      // Restore a known balance for the next test.
      await api("post", "stock-counts")
        .send({ entryKey: key(), reason: "Ajuste", lines: [{ productId: products.cable.id, expectedSellable: after.onHand, countedSellable: 10 }] })
        .expect(201);
    });

    it("keeps damaged units apart: never reserved, never taken from reserved units", async () => {
      // 10 on hand, 3 reserved → only 7 free units can be marked damaged.
      await api("post", "stock-damage").send({ entryKey: key(), reason: "Queda", kind: "MARK_DAMAGED", productId: products.cable.id, quantity: 8 }).expect(409);
      const mark = { entryKey: key(), reason: "Caixa molhada", kind: "MARK_DAMAGED", productId: products.cable.id, quantity: 7 };
      const twice = await Promise.all([api("post", "stock-damage").send(mark), api("post", "stock-damage").send(mark)]);
      expect(twice.map((r) => r.status)).toEqual([201, 201]);
      expect(twice[0].body.id).toBe(twice[1].body.id);
      expect(await balance(products.cable.id)).toEqual({ onHand: 3, reservedQuantity: 3, damagedQuantity: 7 });
      const movements = await db.stockMovement.findMany({ where: { stockAdjustmentId: twice[0].body.id }, orderBy: { bucket: "asc" } });
      expect(movements.map((m) => [m.bucket, m.direction, m.quantity])).toEqual([
        ["SELLABLE", "OUT", 7],
        ["DAMAGED", "IN", 7],
      ]);
      // Damaged units cannot be reserved.
      await api("post", "reservations")
        .send({ entryKey: "res-" + uuid(), productId: products.cable.id, serviceOrderId: serviceOrder.id, quantity: 1 })
        .expect(409);
      // Concurrent write-offs of 5 against 7 damaged → one succeeds.
      const writeOffs = await Promise.all(
        [1, 2].map(() => api("post", "stock-damage").send({ entryKey: key(), reason: "Descarte", kind: "WRITE_OFF", productId: products.cable.id, quantity: 5 })),
      );
      expect(writeOffs.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await balance(products.cable.id)).toEqual({ onHand: 3, reservedQuantity: 3, damagedQuantity: 2 });
      // Restore repaired units back to sellable.
      await api("post", "stock-damage").send({ entryKey: key(), reason: "Reparado", kind: "RESTORE", productId: products.cable.id, quantity: 3 }).expect(409);
      await api("post", "stock-damage").send({ entryKey: key(), reason: "Reparado", kind: "RESTORE", productId: products.cable.id, quantity: 2 }).expect(201);
      expect(await balance(products.cable.id)).toEqual({ onHand: 5, reservedQuantity: 3, damagedQuantity: 0 });
      // Counting damaged units uses the same optimistic rule.
      await api("post", "stock-counts")
        .send({ entryKey: key(), reason: "Inventário avariados", lines: [{ productId: products.cable.id, expectedSellable: 5, countedSellable: 5, expectedDamaged: 1, countedDamaged: 2 }] })
        .expect(409);
      const counted = (await api("post", "stock-counts")
        .send({ entryKey: key(), reason: "Inventário avariados", lines: [{ productId: products.cable.id, expectedSellable: 5, countedSellable: 5, expectedDamaged: 0, countedDamaged: 2 }] })
        .expect(201)).body;
      expect(counted.lines).toEqual([expect.objectContaining({ bucket: "DAMAGED", previousQuantity: 0, newQuantity: 2 })]);
      // Database guards hold independently of the service.
      await expect(db.inventoryProduct.update({ where: { id: products.cable.id }, data: { damagedQuantity: -1 } })).rejects.toThrow();
      await expect(db.inventoryProduct.update({ where: { id: products.cable.id }, data: { onHand: 2 } })).rejects.toThrow();
      const history = (await api("get", "stock-adjustments").expect(200)).body;
      expect(history.length).toBeGreaterThanOrEqual(6);
      expect(history.every((a: any) => a.orgId === org)).toBe(true);
    });
  },
);
