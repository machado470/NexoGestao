import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { StockAgingController, StockAgingService, classifyAging, immobilizedCents } from "./stock-aging";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const DAY = 24 * 60 * 60 * 1000;

describe("stock aging rules (ECOM-18)", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const ago = (d: number) => new Date(now.getTime() - d * DAY);
  it("never treats a new product as stagnant and separates never-sold from stagnant", () => {
    expect(classifyAging({ lastSaleAt: ago(10), createdAt: ago(400), windowDays: 30, now })).toMatchObject({ class: "MOVING", daysWithoutSale: 10 });
    expect(classifyAging({ lastSaleAt: ago(45), createdAt: ago(400), windowDays: 30, now })).toMatchObject({ class: "STAGNANT", daysWithoutSale: 45 });
    expect(classifyAging({ lastSaleAt: null, createdAt: ago(5), windowDays: 30, now })).toMatchObject({ class: "NEW", daysWithoutSale: null, daysSinceCreated: 5 });
    expect(classifyAging({ lastSaleAt: null, createdAt: ago(31), windowDays: 30, now })).toMatchObject({ class: "NEVER_SOLD", daysSinceCreated: 31 });
  });
  it("only values stock with known cost", () => {
    expect(immobilizedCents(10, 500, true)).toBe(5000);
    expect(immobilizedCents(10, 0, true)).toBe(0);
    expect(immobilizedCents(10, 500, false)).toBeNull();
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.STOCK_AGING_TEST_DATABASE_URL === url ? describe : describe.skip)("Stock aging with isolated PostgreSQL (ECOM-18)", () => {
  let app: any, db: PrismaClient, service: StockAgingService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const now = new Date();
  const ago = (d: number) => new Date(now.getTime() - d * DAY);
  const p: Record<string, any> = {};
  const call = (path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer()).get("/commerce/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const product = async (sku: string, data: Record<string, unknown>, cost: { cents: number; known: boolean } | null = { cents: 500, known: true }, orgId = org) => {
    const created = await db.inventoryProduct.create({
      data: { orgId, sku, name: sku, currency: "BRL", costCents: cost?.cents ?? 0, ...data } as any,
    });
    if (cost) {
      await db.productCostRevision.create({
        data: { orgId, productId: created.id, costCents: cost.cents, source: cost.known ? "CREATED" : "BASELINE" },
      });
    }
    return created;
  };
  const sale = async (target: any, when: Date, opts: { quantity?: number; returned?: number; orgId?: string } = {}) => {
    const orgId = opts.orgId ?? org;
    const quantity = opts.quantity ?? 1;
    const o = await db.salesOrder.create({
      data: { orgId, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: actor, status: "FULFILLED", fulfilledAt: when },
    });
    await db.salesOrderLine.create({
      data: {
        orgId, salesOrderId: o.id, productId: target.id, sku: target.sku, name: target.name, quantity, unitPriceCents: 0,
        unitCostCents: 0, totalCents: 0, shippedQuantity: quantity, returnedQuantity: opts.returned ?? 0,
      },
    });
  };
  const entry = (target: any, when: Date, bucket: "SELLABLE" | "DAMAGED" = "SELLABLE") =>
    db.stockMovement.create({
      data: { orgId: org, productId: target.id, direction: "IN", quantity: 1, reason: "Entrada fictícia", actorUserId: actor, entryKey: uuid(), bucket, createdAt: when },
    });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    service = new StockAgingService(db as any);
    const eletrica = await db.productCategory.create({ data: { orgId: org, name: "Elétrica", normalizedName: "ELETRICA" } });
    const marca = await db.productBrand.create({ data: { orgId: org, name: "Marca Fictícia", normalizedName: "MARCA FICTICIA" } });
    p.eletrica = eletrica;
    p.marca = marca;
    p.parado = await product("PARADO", { onHand: 10, createdAt: ago(400), categoryId: eletrica.id, brandId: marca.id });
    await sale(p.parado, ago(120));
    await entry(p.parado, ago(30));
    await entry(p.parado, ago(2), "DAMAGED"); // not an entry of sellable stock
    p.movendo = await product("MOVENDO", { onHand: 5, createdAt: ago(400) });
    await sale(p.movendo, ago(10));
    p.nunca = await product("NUNCA", { onHand: 5, createdAt: ago(200) }, { cents: 0, known: false }); // zero baseline only: unknown cost
    p.novo = await product("NOVO", { onHand: 3, createdAt: ago(5) });
    p.devolvido = await product("DEVOLVIDO", { onHand: 4, createdAt: ago(300) });
    await sale(p.devolvido, ago(100));
    await sale(p.devolvido, ago(20), { quantity: 2, returned: 2 }); // fully returned: not a valid sale
    p.componente = await product("COMPONENTE", { onHand: 8, createdAt: ago(300) });
    const kit = await db.inventoryProduct.create({ data: { orgId: org, sku: "KIT", name: "Kit", kind: "KIT", currency: "BRL", createdAt: ago(300) } });
    await db.inventoryKitComponent.create({ data: { orgId: org, kitId: kit.id, componentId: p.componente.id, quantity: 2 } });
    await sale(kit, ago(15)); // counts for the component
    p.reservado = await product("RESERVADO", { onHand: 4, reservedQuantity: 4, createdAt: ago(300) });
    p.avariado = await product("AVARIADO", { onHand: 2, damagedQuantity: 5, createdAt: ago(300) });
    const parent = await db.inventoryProduct.create({ data: { orgId: org, sku: "LUMI", name: "Luminária", kind: "PARENT", currency: "BRL", categoryId: eletrica.id, createdAt: ago(300) } });
    p.variante = await product("LUMI-110", { kind: "VARIANT", parentId: parent.id, variant: "110V", onHand: 6, createdAt: ago(200) });
    p.inativo = await product("INATIVO", { onHand: 7, createdAt: ago(300), active: false });
    await sale(p.inativo, ago(200));
    // Partial shipment of an open order 50 days ago (no fulfilledAt): the shipment date is the sale date.
    p.parcial = await product("PARCIAL", { onHand: 9, createdAt: ago(300) });
    const open = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 0, totalCents: 0, actorUserId: actor, status: "OPEN" } });
    const line = await db.salesOrderLine.create({
      data: { orgId: org, salesOrderId: open.id, productId: p.parcial.id, sku: "PARCIAL", name: "PARCIAL", quantity: 2, unitPriceCents: 0, unitCostCents: 0, totalCents: 0, shippedQuantity: 1 },
    });
    const shipment = await db.shipment.create({ data: { orgId: org, salesOrderId: open.id, entryKey: uuid(), requestHash: "x", actorUserId: actor, shippedAt: ago(50) } });
    await db.shipmentLine.create({ data: { orgId: org, shipmentId: shipment.id, orderLineId: line.id, quantity: 1 } });
    // Another organization sells "PARADO" yesterday: it must not count here.
    const foreignParado = await product("PARADO", { onHand: 1, createdAt: ago(400) }, { cents: 1, known: true }, foreign);
    await sale(foreignParado, ago(1), { orgId: foreign });

    const module = await Test.createTestingModule({
      controllers: [StockAgingController],
      providers: [StockAgingService, { provide: PrismaService, useValue: db }],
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
    for (const model of ["stockMovement", "shipmentLine", "shipment", "salesOrderLine", "salesOrder", "productCostRevision", "inventoryKitComponent"]) {
      await (db as any)[model].deleteMany({ where });
    }
    await db.inventoryProduct.deleteMany({ where: { ...where, kind: "VARIANT" } });
    await db.inventoryProduct.deleteMany({ where });
    await db.productCategory.deleteMany({ where });
    await db.productBrand.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("classifies with the documented rules and never double counts kits, returns, reservations or damage", async () => {
    const r = await service.report(org, { days: "90" }, now);
    const by = Object.fromEntries(r.rows.map((x) => [x.sku, x]));
    expect(Object.keys(by).sort()).toEqual(["AVARIADO", "DEVOLVIDO", "LUMI-110", "NOVO", "NUNCA", "PARADO"].sort());
    expect(by.PARADO).toMatchObject({ class: "STAGNANT", daysWithoutSale: 120, available: 10, unitCostCents: 500, immobilizedCents: 5000, category: "Elétrica", brand: "Marca Fictícia" });
    expect(by.PARADO.lastEntryAt?.slice(0, 10)).toBe(ago(30).toISOString().slice(0, 10)); // damaged entry ignored
    expect(by.DEVOLVIDO).toMatchObject({ class: "STAGNANT", daysWithoutSale: 100 }); // returned sale does not count
    expect(by.NUNCA).toMatchObject({ class: "NEVER_SOLD", daysWithoutSale: null, daysSinceCreated: 200, unitCostCents: null, immobilizedCents: null, lastEntryAt: null });
    expect(by.NOVO).toMatchObject({ class: "NEW", daysSinceCreated: 5 });
    expect(by.AVARIADO).toMatchObject({ available: 2, damaged: 5, immobilizedCents: 1000 }); // damaged units not valued
    expect(by["LUMI-110"]).toMatchObject({ class: "NEVER_SOLD", category: "Elétrica" }); // variant inherits the parent's category
    expect(r.summary).toMatchObject({
      stagnant: 2, neverSold: 3, new: 1, moving: 3, withoutAvailable: 1,
      immobilizedCents: 5000 + 4 * 500 + 2 * 500 + 6 * 500, unknownCostProducts: 1,
    });
    // NEW is listed last, never mixed with stagnant products.
    expect(r.rows.at(-1)!.sku).toBe("NOVO");
    // Partial shipment 50 days ago: stagnant at 30 days, moving at 60.
    expect((await service.report(org, { days: "30" }, now)).rows.find((x) => x.sku === "PARCIAL")).toMatchObject({ class: "STAGNANT", daysWithoutSale: 50 });
    expect((await service.report(org, { days: "60" }, now)).rows.find((x) => x.sku === "PARCIAL")).toBeUndefined();
    // At 180 days the product last sold 120 days ago is moving.
    expect((await service.report(org, { days: "180" }, now)).rows.find((x) => x.sku === "PARADO")).toBeUndefined();
  });

  it("filters by category, brand, status and class and sorts by days or value", async () => {
    expect((await service.report(org, { days: "90", categoryId: p.eletrica.id }, now)).rows.map((x) => x.sku).sort()).toEqual(["LUMI-110", "PARADO"]);
    expect((await service.report(org, { days: "90", brandId: p.marca.id }, now)).rows.map((x) => x.sku)).toEqual(["PARADO"]);
    expect((await service.report(org, { days: "90", status: "inactive" }, now)).rows.map((x) => x.sku)).toEqual(["INATIVO"]);
    expect((await service.report(org, { days: "90", status: "all" }, now)).rows.some((x) => x.sku === "INATIVO")).toBe(true);
    expect((await service.report(org, { days: "90", class: "NEVER_SOLD" }, now)).rows.every((x) => x.class === "NEVER_SOLD")).toBe(true);
    const byValue = (await service.report(org, { days: "90", sort: "value" }, now)).rows.map((x) => x.sku);
    expect(byValue.slice(0, 2)).toEqual(["PARADO", "LUMI-110"]);
    expect(byValue.at(-1)).toBe("NOVO");
    const byDays = (await service.report(org, { days: "90", sort: "days" }, now)).rows.map((x) => x.sku);
    expect(byDays[0]).toBe("AVARIADO"); // 300 days since registration, never sold
  });

  it("searches by name or SKU and pages on the server, keeping the whole list for screens that do not ask for a page (Comercial · Lote 6)", async () => {
    const whole = await service.report(org, { days: "90" }, now);
    expect(whole).toMatchObject({ total: whole.rows.length, page: 1, pages: 1 });
    // Ao custo conhecido: parados 5000 + 2000, sem venda 1000 + 3000; o estoque inclui também o que vende e o recém-cadastrado.
    expect(whole.summary).toMatchObject({ stagnantCents: 7000, neverSoldCents: 4000, immobilizedCents: 11000, stockCents: 11000 + 3 * 500 + (5 + 8 + 9) * 500 });
    const found = await service.report(org, { days: "90", q: " lúmi ", page: "1" }, now);
    expect(found.rows.map((x) => x.sku)).toEqual(["LUMI-110"]);
    expect(found.summary).toMatchObject({ stagnant: 0, neverSold: 1, stockCents: 3000 });
    const extra = [];
    for (let i = 10; i < 32; i += 1) extra.push((await product(`FILA-${i}`, { onHand: 1, createdAt: ago(200 + i) })).id);
    try {
      const pages = await Promise.all(["1", "2"].map((page) => service.report(org, { days: "90", q: "fila", page }, now)));
      expect(pages.map((x) => [x.total, x.page, x.pages, x.rows.length])).toEqual([[22, 1, 2, 20], [22, 2, 2, 2]]);
      expect(new Set(pages.flatMap((x) => x.rows.map((row) => row.sku))).size).toBe(22);
      expect((await service.report(org, { days: "90", q: "fila", page: "9" }, now)).page).toBe(2);
      expect((await service.report(org, { days: "90", q: "fila" }, now)).rows).toHaveLength(22);
      expect((await service.csv(org, { days: "90", q: "fila", page: "2" })).csv.trim().split("\r\n")).toHaveLength(23);
    } finally {
      await db.productCostRevision.deleteMany({ where: { productId: { in: extra } } });
      await db.inventoryProduct.deleteMany({ where: { id: { in: extra } } });
    }
    await expect(service.report(org, { page: "0" }, now)).rejects.toThrow("Página inválida");
  });

  it("serves JSON and CSV only to ADMIN of the same organization, validating every filter", async () => {
    const body = (await call("stock-aging?days=90").expect(200)).body;
    expect(body.rows.find((x: any) => x.sku === "PARADO").daysWithoutSale).toBe(120);
    expect(body.rules.length).toBeGreaterThan(3);
    const csv = (await call("stock-aging/export?days=90&sort=value").expect(200)).body;
    expect(csv.filename).toBe("estoque-parado-90d.csv");
    const lines = csv.csv.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe("sku;produto;situacao_analise;dias_sem_venda;dias_desde_cadastro;ultima_venda;ultima_entrada;disponivel;reservado;avariado;custo_unitario;valor_imobilizado;categoria;marca;ativo");
    expect(lines[1]).toMatch(/^PARADO;PARADO;Parado;120;400;/);
    expect(lines.find((l: string) => l.startsWith("NUNCA;"))).toMatch(/;Sem vendas registradas;;200;;;5;0;0;;;;;sim$/);
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) await call("stock-aging", role).expect(403);
    for (const bad of ["days=45", "status=deleted", "sort=name", "class=MOVING", "categoryId=x"]) await call(`stock-aging?${bad}`).expect(400);
    const other = (await call("stock-aging?days=90", "ADMIN", foreign).expect(200)).body;
    expect(other.rows).toEqual([]);
    expect(other.summary.moving).toBe(1);
  });
});
