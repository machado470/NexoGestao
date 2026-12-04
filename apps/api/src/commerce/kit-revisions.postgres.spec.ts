import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { KitCompositionController, KitCompositionService } from "./kit-revisions";
import { KitCostService } from "./kit-cost";
import { CommerceService } from "./commerce.service";
import { PurchasesService } from "./purchases";
import { SalesOrdersService } from "./sales-orders";
import { SalesOrderEditService } from "./order-edit";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.KIT_REVISIONS_TEST_DATABASE_URL === url ? describe : describe.skip)("Versioned kit composition with isolated PostgreSQL (ECOM-03)", () => {
  let app: any, db: PrismaClient, commerce: CommerceService, purchases: PurchasesService, sales: SalesOrdersService, edits: SalesOrderEditService, cost: KitCostService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const o: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, body?: object, role = "ADMIN", tenant = org) => {
    const r = request(app.getHttpServer())[method]("/commerce/products/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
    return body ? r.send(body) : r;
  };
  const receive = async (target: any, quantity: number, unitCostCents: number) => {
    const supplier = await db.supplier.upsert({ where: { id: org }, update: {}, create: { id: org, orgId: org, name: "Fornecedor fictício" } });
    const po = await purchases.create(org, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: target.id, quantity, unitCostCents }] } as any);
    await purchases.receive(org, actor, po.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: po.lines[0].id, quantity }] } as any);
  };
  const sell = (quantity: number) => sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: p.kit.id, quantity }] } as any);
  const stock = async () => Object.fromEntries(await Promise.all(["a", "b", "c"].map(async (k) => {
    const x = await db.inventoryProduct.findUniqueOrThrow({ where: { id: p[k].id } });
    return [k, { onHand: x.onHand, reserved: x.reservedQuantity }];
  })));
  const reservationsOf = async (orderId: string) => {
    const rows = await db.stockReservation.groupBy({ by: ["productId"], where: { orgId: org, salesOrderId: orderId, releasedAt: null, consumedAt: null }, _sum: { quantity: true } });
    return Object.fromEntries(rows.map((r) => [r.productId, r._sum.quantity]));
  };
  const revisionCount = () => db.kitCompositionRevision.count({ where: { orgId: org, kitId: p.kit.id } });
  const edit = (components: Array<[string, number]>, expectedVersion: number, entryKey = "kc-" + uuid()) =>
    call("post", `${p.kit.id}/composition`, { expectedVersion, entryKey, reason: "Troca de fornecedor (fictício)", components: components.map(([k, quantity]) => ({ productId: p[k].id, quantity })) });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    commerce = new CommerceService(db as any);
    purchases = new PurchasesService(db as any);
    sales = new SalesOrdersService(db as any, {} as any);
    edits = new SalesOrderEditService(db as any, sales);
    cost = new KitCostService(db as any);
    p.a = await commerce.createProduct(org, { sku: "A", name: "Componente A", expectedCurrency: "BRL", minQuantity: 0, costCents: 100, saleCents: 0 } as any, actor);
    p.b = await commerce.createProduct(org, { sku: "B", name: "Componente B", expectedCurrency: "BRL", minQuantity: 0, costCents: 300, saleCents: 0 } as any, actor);
    // C: unknown cost (cost 0 with only the baseline record).
    p.c = await db.inventoryProduct.create({ data: { orgId: org, sku: "C", name: "Componente C", currency: "BRL" } });
    await db.productCostRevision.create({ data: { orgId: org, productId: p.c.id, costCents: 0, source: "BASELINE" } });
    await receive(p.a, 40, 100);
    await receive(p.b, 20, 300);
    await db.inventoryProduct.update({ where: { id: p.c.id }, data: { onHand: 20 } });
    p.kit = await commerce.createKit(org, { sku: "KIT", name: "Kit", expectedCurrency: "BRL", saleCents: 2000, components: [{ sku: "A", quantity: 2 }, { sku: "B", quantity: 1 }] } as any, actor);
    p.alien = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "ALIEN", name: "Alien", currency: "BRL" } });
    const module = await Test.createTestingModule({
      controllers: [KitCompositionController],
      providers: [KitCompositionService, { provide: PrismaService, useValue: db }],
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
    const where = { orgId: { in: [org, foreign] } };
    for (const model of [
      "auditEvent", "stockMovement", "salesReturnLine", "salesReturn", "shipmentLine", "shipment", "stockReservation", "salesOrderEdit", "salesOrderLine", "salesOrder",
      "productCostRevision", "productPriceRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier",
      "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("starts the history at creation and previews a change without writing", async () => {
    const history = (await call("get", `${p.kit.id}/composition`).expect(200)).body;
    expect(history.revisions.map((r: any) => [r.version, r.source, r.current, r.components.map((c: any) => `${c.sku}x${c.quantity}`).join(",")])).toEqual([[1, "CREATED", true, "Ax2,Bx1"]]);
    o.before = await sell(2); // reserves A4 B2 with revision 1
    o.toCancel = await sell(1); // A2 B1
    const preview = (await call("post", `${p.kit.id}/composition/preview`, { expectedVersion: 1, components: [{ productId: p.a.id, quantity: 1 }, { productId: p.c.id, quantity: 2 }] }).expect(201)).body;
    expect(preview).toMatchObject({ editable: true, changed: true, currentVersion: 1 });
    expect(preview.changes.map((c: any) => [c.sku, c.change, c.quantityBefore, c.quantityAfter])).toEqual([["A", "CHANGED", 2, 1], ["B", "REMOVED", 1, null], ["C", "ADDED", null, 2]]);
    expect(preview.before).toMatchObject({ totalCents: 500, complete: true });
    expect(preview.after).toMatchObject({ totalCents: 100, complete: false, unknownComponents: ["C"] }); // C unknown: known part only, flagged
    expect(preview.after.availableKits).toBe(10); // C: 20 available / 2
    expect(await revisionCount()).toBe(1);
  });

  it("applies a new revision atomically, idempotently and audited, without touching earlier reservations", async () => {
    const reservedBefore = await reservationsOf(o.before.id);
    const key = "kc-" + uuid();
    const body = (await edit([["a", 1], ["c", 2]], 1, key).expect(201)).body;
    expect(body.revisions[0]).toMatchObject({ version: 2, source: "EDIT", current: true, reason: "Troca de fornecedor (fictício)" });
    expect(body.revisions[1]).toMatchObject({ version: 1, current: false });
    expect((await edit([["a", 1], ["c", 2]], 1, key).expect(201)).body.revisions).toHaveLength(2); // replay
    await edit([["a", 3]], 1, key).expect(409); // same key, other body
    await edit([["a", 5]], 1).expect(409); // stale version
    await edit([["a", 1], ["c", 2]], 2).expect(400); // no change
    const current = await db.inventoryKitComponent.findMany({ where: { kitId: p.kit.id }, orderBy: { componentId: "asc" } });
    expect(current.map((c) => [c.componentId, c.quantity]).sort()).toEqual([[p.a.id, 1], [p.c.id, 2]].sort());
    expect(await reservationsOf(o.before.id)).toEqual(reservedBefore);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: p.kit.id, action: "KIT_COMPOSITION_UPDATED" } });
    expect((audit.metadata as any).changes.map((c: any) => c.change).sort()).toEqual(["ADDED", "CHANGED", "REMOVED"]);
    // A new sale uses revision 2; the old line keeps revision 1.
    o.after = await sell(1);
    const lines = await db.salesOrderLine.findMany({ where: { salesOrderId: { in: [o.before.id, o.after.id] } }, include: { kitRevision: true } });
    expect(Object.fromEntries(lines.map((l) => [l.salesOrderId === o.before.id ? "before" : "after", [l.kitRevision?.version, l.unitCostCents, l.unitCostKnown]]))).toEqual({
      before: [1, 500, true], after: [2, 100, false],
    });
    expect(await reservationsOf(o.after.id)).toEqual({ [p.a.id]: 1, [p.c.id]: 2 });
  });

  it("cancels, ships and returns with the revision actually sold", async () => {
    const s0 = await stock();
    await sales.cancel(org, actor, o.toCancel.id, { reason: "Teste fictício" } as any);
    const s1 = await stock();
    expect([s0.a.reserved - s1.a.reserved, s0.b.reserved - s1.b.reserved, s0.c.reserved - s1.c.reserved]).toEqual([2, 1, 0]); // exactly rev 1
    const line = o.before.lines[0];
    await sales.ship(org, actor, o.before.id, { entryKey: "ship-" + uuid(), lines: [{ orderLineId: line.id, quantity: 1 }] } as any);
    const s2 = await stock();
    expect([s1.a.onHand - s2.a.onHand, s1.b.onHand - s2.b.onHand, s1.c.onHand - s2.c.onHand]).toEqual([2, 1, 0]);
    await sales.ship(org, actor, o.before.id, { entryKey: "ship-" + uuid(), lines: [{ orderLineId: line.id, quantity: 1 }] } as any);
    expect(await reservationsOf(o.before.id)).toEqual({});
    const s3 = await stock();
    await sales.returnOrder(org, actor, o.before.id, { entryKey: "ret-" + uuid(), reason: "Devolução fictícia", lines: [{ orderLineId: line.id, quantity: 1, condition: "SELLABLE" }] } as any);
    const s4 = await stock();
    expect([s4.a.onHand - s3.a.onHand, s4.b.onHand - s3.b.onHand, s4.c.onHand - s3.c.onHand]).toEqual([2, 1, 0]); // rev 1 components back, never C
  });

  it("keeps a kept kit line on its revision in order edits and warns about it", async () => {
    const order = await db.salesOrder.findUniqueOrThrow({ where: { id: o.after.id } });
    await edit([["a", 2], ["b", 1]], 2).expect(201); // revision 3
    const preview = await edits.preview(org, order.id, { expectedVersion: order.version, lines: [{ productId: p.kit.id, quantity: 2 }] });
    expect(preview.notices.join()).toMatch(/mantém a composição registrada na venda/);
    expect(preview.stock.map((s) => [s.sku, s.delta])).toEqual([["A", 1], ["C", 2]]); // revision 2 parts, not revision 3
    await edits.apply(org, actor, order.id, { expectedVersion: order.version, entryKey: "ed-" + uuid(), lines: [{ productId: p.kit.id, quantity: 2 }] });
    expect(await reservationsOf(order.id)).toEqual({ [p.a.id]: 2, [p.c.id]: 4 });
  });

  it("serializes concurrent edits and keeps sales consistent with the revision they record", async () => {
    const attempts = await Promise.all([edit([["a", 3], ["b", 1]], 3), edit([["a", 4], ["b", 1]], 3)]);
    expect(attempts.map((r) => r.status).sort()).toEqual([201, 409]);
    const results = await Promise.allSettled([sell(1), edit([["a", 1], ["b", 2]], 4), sell(1)]);
    for (const r of [results[0], results[2]]) {
      if (r.status === "rejected") {
        expect(String(r.reason)).toMatch(/composição de um kit mudou/);
        continue;
      }
      const saleLine = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: r.value.id }, include: { kitRevision: { include: { components: true } } } });
      const expected = Object.fromEntries(saleLine.kitRevision!.components.map((c) => [c.componentId, c.quantity]));
      expect(await reservationsOf(r.value.id)).toEqual(expected); // reservations always match the recorded revision
    }
    const versions = (await db.kitCompositionRevision.findMany({ where: { kitId: p.kit.id }, orderBy: { version: "asc" } })).map((r) => r.version);
    expect(versions).toEqual(versions.map((_, i) => i + 1)); // no gaps, no duplicates
  });

  it("reports kit cost by the revision in effect at a date", async () => {
    const revisions = await db.kitCompositionRevision.findMany({ where: { kitId: p.kit.id }, orderBy: { version: "asc" } });
    const atRev2 = await cost.breakdown(org, p.kit.id, new Date(revisions[1].effectiveAt.getTime() + 1).toISOString());
    expect(atRev2).toMatchObject({ revision: { version: 2 }, complete: false, unknownComponents: ["C"] });
    const atRev1 = await cost.breakdown(org, p.kit.id, revisions[0].effectiveAt.toISOString());
    expect(atRev1).toMatchObject({ revision: { version: 1 }, complete: true });
    expect(atRev1.components.map((c: any) => c.sku)).toEqual(["A", "B"]);
  });

  it("guards history and consistency in the database", async () => {
    const [first] = await db.kitCompositionRevision.findMany({ where: { kitId: p.kit.id }, orderBy: { version: "asc" }, take: 1 });
    await expect(db.$executeRaw`UPDATE "KitCompositionRevision" SET reason = 'x' WHERE id = ${first.id}`).rejects.toThrow(/não podem ser alteradas/);
    await expect(db.kitCompositionRevisionComponent.create({ data: { orgId: org, revisionId: first.id, componentId: p.c.id, quantity: 1 } })).rejects.toThrow(/fechada/);
    await expect(db.inventoryKitComponent.updateMany({ where: { kitId: p.kit.id, componentId: p.a.id }, data: { quantity: 99 } })).rejects.toThrow(/difere da revisão vigente/);
    const order = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: actor, status: "CANCELED", canceledAt: new Date() } });
    await expect(db.salesOrderLine.create({ data: { orgId: org, salesOrderId: order.id, productId: p.kit.id, sku: "KIT", name: "Kit", quantity: 1, unitPriceCents: 0, unitCostCents: 0, totalCents: 0, kitRevisionId: first.id } })).rejects.toThrow(/composição do kit mudou/);
    await expect(db.salesOrderLine.create({ data: { orgId: org, salesOrderId: order.id, productId: p.a.id, sku: "A", name: "A", quantity: 1, unitPriceCents: 0, unitCostCents: 0, totalCents: 0, kitRevisionId: first.id } })).rejects.toThrow(/Somente kits/);
    const line = await db.salesOrderLine.findFirstOrThrow({ where: { salesOrderId: o.before.id } });
    await expect(db.$executeRaw`UPDATE "SalesOrderLine" SET "kitRevisionId" = NULL WHERE id = ${line.id}`).rejects.toThrow(/não pode ser alterada/);
  });

  it("rolls back invalid changes and isolates organizations", async () => {
    const count = await revisionCount();
    const inactive = await commerce.createProduct(org, { sku: "INATIVO", name: "Inativo", expectedCurrency: "BRL", minQuantity: 0, costCents: 1, saleCents: 0 } as any, actor);
    await db.inventoryProduct.update({ where: { id: inactive.id }, data: { active: false } });
    const latest = (await db.kitCompositionRevision.findFirstOrThrow({ where: { kitId: p.kit.id }, orderBy: { version: "desc" } })).version;
    await call("post", `${p.kit.id}/composition`, { expectedVersion: latest, entryKey: "kc-" + uuid(), components: [{ productId: inactive.id, quantity: 1 }] }).expect(409);
    await call("post", `${p.kit.id}/composition`, { expectedVersion: latest, entryKey: "kc-" + uuid(), components: [{ productId: p.alien.id, quantity: 1 }] }).expect(400);
    await call("post", `${p.kit.id}/composition`, { expectedVersion: latest, entryKey: "kc-" + uuid(), components: [{ productId: p.kit.id, quantity: 1 }] }).expect(400);
    expect(await revisionCount()).toBe(count);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await call("get", `${p.kit.id}/composition`, undefined, role).expect(403);
    await call("get", `${p.kit.id}/composition`, undefined, "ADMIN", foreign).expect(404);
    await call("post", `${p.kit.id}/composition`, { expectedVersion: latest, entryKey: "kc-" + uuid(), components: [{ productId: p.a.id, quantity: 9 }] }, "ADMIN", foreign).expect(404);
  });
});
