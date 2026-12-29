import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { LegacySuppliersController } from "./legacy-suppliers";
import { PurchasesController, PurchasesService } from "./purchases";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

/**
 * Comercial · Lote 4 — listas de Compras com PostgreSQL isolado: busca, filtros, contagens e páginas valem para todos os
 * registros; o detalhe é lido pelo identificador; os produtos do fornecedor vêm por página; empresas ficam isoladas.
 */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.PURCHASE_LISTS_TEST_DATABASE_URL === url ? describe : describe.skip)("Purchase lists with isolated PostgreSQL (Comercial · Lote 4)", () => {
  jest.setTimeout(60_000);
  let app: any, db: PrismaClient, service: PurchasesService;
  const org = uuid(), foreign = uuid(), actor = uuid(), stranger = uuid();
  const DAY = 86_400_000;
  // 22h30 do dia 29 em São Paulo já é dia 30 em UTC: a previsão compara o dia da empresa.
  const now = new Date("2026-12-30T01:30:00.000Z");
  const day = (offset: number) => new Date(Date.UTC(2026, 11, 29 + offset, 12));
  const suppliers: any[] = [], products: any[] = [];
  let foreignSupplier: any, foreignOrder: any;
  const get = (path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer()).get("/commerce/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const everyPage = async <T,>(read: (page: number) => Promise<{ items: T[]; pages: number; total: number }>) => {
    const first = await read(1);
    const items = [...first.items];
    for (let page = 2; page <= first.pages; page += 1) items.push(...(await read(page)).items);
    expect(items).toHaveLength(first.total);
    return items;
  };
  const order = (index: number, data: Record<string, unknown>, orgId = org, supplierId = suppliers[index % 4].id, product = products[index % 50]) =>
    db.purchaseOrder.create({
      data: {
        orgId, supplierId, entryKey: "po-" + uuid(), currency: "BRL", totalCents: 1000, actorUserId: actor,
        createdAt: new Date(now.getTime() - index * DAY - 3_600_000),
        lines: { create: [{ productId: product.id, sku: product.sku, name: product.name, quantityOrdered: 10, unitCostCents: 100, totalCents: 1000, ...(data.received ? { quantityReceived: data.received as number } : {}) }] },
        ...(({ received: _, ...rest }) => rest)(data as any),
      } as any,
      include: { lines: true },
    });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: "Compras", slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })) });
    // 38 fornecedores: 34 ativos e 4 inativos. Os quatro primeiros têm compras.
    for (let i = 0; i < 38; i += 1)
      suppliers.push(await db.supplier.create({ data: { orgId: org, name: `Fornecedor ${String(i + 1).padStart(2, "0")}`, active: i < 34, document: i === 0 ? "12345678000195" : null } }));
    for (let i = 0; i < 230; i += 1)
      products.push(await db.inventoryProduct.create({ data: { orgId: org, sku: `SKU-${String(i + 1).padStart(3, "0")}`, name: `Peça fictícia ${i + 1}`, currency: "BRL", kind: "SIMPLE" } }));
    await db.supplierProduct.createMany({ data: products.map((p, i) => ({ orgId: org, supplierId: suppliers[0].id, productId: p.id, supplierSku: i === 7 ? "COD-ESPECIAL" : null, leadTimeDays: 5 })) });
    foreignSupplier = await db.supplier.create({ data: { orgId: foreign, name: "Fornecedor 01", document: "12345678000195" } });
    const foreignProduct = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "SKU-001", name: "Peça fictícia 1", currency: "BRL", kind: "SIMPLE" } });
    // 70 compras: 20 a receber (8 atrasadas, 7 nos próximos dias, 5 sem previsão), 10 em parte, 35 recebidas, 5 canceladas.
    for (let i = 0; i < 70; i += 1) {
      if (i < 20) await order(i, { expectedAt: i < 8 ? day(-1 - i) : i < 15 ? day(i - 8) : null });
      else if (i < 30) await order(i, { status: "PARTIALLY_RECEIVED", received: 4, expectedAt: i === 20 ? day(-1) : day(30) });
      else if (i < 65) await order(i, { status: "RECEIVED", received: 10, receivedAt: now, expectedAt: day(-40) });
      else await order(i, { status: "CANCELED", canceledAt: now, cancelReason: "teste" });
    }
    foreignOrder = await order(0, { expectedAt: day(-3) }, foreign, foreignSupplier.id, foreignProduct);
    const module = await Test.createTestingModule({ controllers: [PurchasesController, LegacySuppliersController], providers: [PurchasesService, { provide: PrismaService, useValue: db }] })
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
    service = module.get(PurchasesService);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    for (const table of ["stockMovement", "productCostRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "inventoryProduct", "person", "user"])
      await (db as any)[table].deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  }, 120_000);

  it("requires an administrator on every read and refuses invalid filters", async () => {
    for (const path of ["purchase-orders", "suppliers", "suppliers/directory", `suppliers/${suppliers[0].id}`, `suppliers/${suppliers[0].id}/products`]) {
      await request(app.getHttpServer()).get("/commerce/" + path).expect(401);
      for (const role of ["MANAGER", "STAFF", "VIEWER"]) await get(path, role).expect(403);
      await get(path).expect(200);
    }
    const long = "a".repeat(121);
    for (const path of [
      "purchase-orders?page=0", "purchase-orders?page=x", "purchase-orders?page=1e300", "purchase-orders?status=BOGUS", "purchase-orders?delivery=ontem", "purchase-orders?days=0", "purchase-orders?days=x",
      "purchase-orders?supplierId=x", `purchase-orders?q=${long}`, "suppliers/directory?active=talvez", "suppliers/directory?page=0", `suppliers/directory?q=${long}`, "suppliers?page=0", `suppliers?q=${long}`,
      "suppliers/x", "suppliers/x/products", `suppliers/${suppliers[0].id}/products?page=0`,
    ]) await get(path).expect(400);
  });

  it("filters every purchase, and the counts always describe the same search", async () => {
    const all = await service.list(org, 1, {}, now);
    expect(all).toMatchObject({ total: 70, pages: 3, late: 9, totals: { OPEN: 20, PARTIALLY_RECEIVED: 10, RECEIVED: 35, CANCELED: 5 } });
    for (const status of ["OPEN", "PARTIALLY_RECEIVED", "RECEIVED", "CANCELED"] as const) {
      const items = await everyPage((page) => service.list(org, page, { status }, now));
      expect(items).toHaveLength(all.totals[status]);
      expect(items.every((item) => item.status === status)).toBe(true);
    }
    // Só o que falta receber pode atrasar: as recebidas com previsão antiga ficam fora.
    const late = await service.list(org, 1, { delivery: "late" }, now);
    expect(late).toMatchObject({ total: 9, late: 9, totals: { OPEN: 8, PARTIALLY_RECEIVED: 1, RECEIVED: 0, CANCELED: 0 } });
    expect((await service.list(org, 1, { delivery: "late", status: "PARTIALLY_RECEIVED" }, now)).total).toBe(1);
    expect((await service.list(org, 1, { delivery: "next" }, now)).total).toBe(7);
    expect((await service.list(org, 1, { delivery: "none" }, now)).total).toBe(5);
    expect((await service.list(org, 1, { days: 30 }, now)).total).toBe(30);
    const supplier = await everyPage((page) => service.list(org, page, { supplierId: suppliers[1].id }, now));
    expect(supplier.every((item) => item.supplier.id === suppliers[1].id)).toBe(true);
    expect(supplier.length).toBe(await db.purchaseOrder.count({ where: { orgId: org, supplierId: suppliers[1].id } }));
  });

  it("finds a purchase by supplier, document, product, NF-e and the code on the screen", async () => {
    const [first] = (await service.list(org, 1, {}, now)).items;
    const key = "3526".padEnd(44, "7");
    const full = await service.get(org, first.id);
    await db.purchaseReceipt.create({ data: { orgId: org, purchaseOrderId: first.id, entryKey: "rc-" + uuid(), invoiceKey: key, valueCents: 0, actorUserId: stranger } });
    const totalOf = async (q: string) => (await service.list(org, 1, { q }, now)).total;
    const ofFirst = await db.purchaseOrder.count({ where: { orgId: org, supplierId: suppliers[0].id } });
    expect(await totalOf("fornecedor 01")).toBe(ofFirst);
    expect(await totalOf("12.345.678/0001-95")).toBe(ofFirst);
    expect(await totalOf(full.lines[0].sku.toLowerCase())).toBe(2); // o mesmo produto em duas compras
    for (const q of [`#${first.id.slice(0, 8).toUpperCase()}`, first.id, key, key.slice(-10)]) {
      const found = await service.list(org, 1, { q }, now);
      expect(found.items.map((item) => item.id)).toContain(first.id);
    }
    expect((await service.list(org, 1, { q: first.id }, now)).total).toBe(1);
    expect((await service.list(org, 1, { q: "100%" }, now)).total).toBe(0);
    expect((await service.list(org, 1, { q: "não existe" }, now)).totals).toEqual({ OPEN: 0, PARTIALLY_RECEIVED: 0, RECEIVED: 0, CANCELED: 0 });
  });

  it("answers the last existing page when the requested one is gone", async () => {
    expect(await service.list(org, 99, {}, now)).toMatchObject({ page: 3, pages: 3, total: 70 });
    expect((await service.list(org, 99, {}, now)).items).toHaveLength(10);
    expect(await service.list(org, 2, { status: "CANCELED" }, now)).toMatchObject({ page: 1, pages: 1, total: 5 });
    expect(await service.list(org, 5, { q: "não existe" }, now)).toMatchObject({ page: 1, pages: 1, total: 0, items: [] });
    expect((await service.suppliers(org, 9)).items).toHaveLength(8);
    expect(await service.supplierProducts(org, suppliers[0].id, 99)).toMatchObject({ page: 23, pages: 23 });
  });

  it("lists suppliers by registration with counts instead of every linked product", async () => {
    expect((await service.suppliers(org)).total).toBe(38);
    const active = await everyPage((page) => service.suppliers(org, page, "", "active"));
    expect(active).toHaveLength(34);
    expect(active.every((item) => item.active)).toBe(true);
    expect((await service.suppliers(org, 1, "", "inactive")).items.map((item) => item.active)).toEqual([false, false, false, false]);
    expect(active[0]).toMatchObject({ name: "Fornecedor 01", linkedProducts: 230 });
    expect(active[0].openPurchaseOrders).toBe(await db.purchaseOrder.count({ where: { orgId: org, supplierId: suppliers[0].id, status: { in: ["OPEN", "PARTIALLY_RECEIVED"] } } }));
    expect((await service.suppliers(org, 1, "12.345.678/0001-95")).items.map((item) => item.id)).toEqual([suppliers[0].id]);
    const body = (await get("suppliers/directory").expect(200)).text;
    console.log(`fornecedores: ${Buffer.byteLength(body)} bytes com 230 produtos vinculados`);
    expect(Buffer.byteLength(body)).toBeLessThan(16_000);
    expect(body).not.toContain("SKU-");
  });

  // Compatibilidade temporária: remover com legacy-suppliers.ts (Plano Mestre, seção 22.2).
  it("keeps the previous supplier list, with every linked product, for the Web published before this API", async () => {
    const body = (await get("suppliers?page=1&q=").expect(200)).body;
    expect(Object.keys(body).sort()).toEqual(["items", "page", "pages", "total"]);
    expect(body).toMatchObject({ total: 38, page: 1, pages: 2 });
    expect(body.items).toHaveLength(30);
    // Os campos de antes, sem nenhum a mais nem a menos.
    const supplierFields = ["active", "createdAt", "document", "email", "id", "name", "notes", "orgId", "phone", "products", "updatedAt"];
    for (const item of body.items) expect(Object.keys(item).sort()).toEqual(supplierFields);
    const [first, second] = body.items;
    expect(first).toMatchObject({ id: suppliers[0].id, name: "Fornecedor 01", document: "12345678000195", active: true });
    expect(second.products).toEqual([]);
    expect(first.products).toHaveLength(230);
    expect(first.products.map((link: any) => link.productId)).toEqual(products.map((product) => product.id).sort());
    expect(first.products.find((link: any) => link.productId === products[7].id)).toEqual({ productId: products[7].id, supplierSku: "COD-ESPECIAL", leadTimeDays: 5, lastCostCents: null, product: { sku: "SKU-008", name: "Peça fictícia 8" } });
    expect((await get("suppliers?page=2").expect(200)).body.items.some((item: any) => item.active === false)).toBe(true);
    expect((await get("suppliers?q=12.345.678").expect(200)).body.items.map((item: any) => item.id)).toEqual([suppliers[0].id]);
    const alien = (await get("suppliers", "ADMIN", foreign).expect(200)).body;
    expect(alien.items).toEqual([expect.objectContaining({ id: foreignSupplier.id, products: [] })]);
  });

  it("answers the previous purchase list request with the same meaning", async () => {
    const body = (await get("purchase-orders?page=1&status=OPEN").expect(200)).body;
    expect(body).toMatchObject({ total: 20, page: 1, pages: 1, totals: { OPEN: 20, PARTIALLY_RECEIVED: 10, RECEIVED: 35, CANCELED: 5 } });
    expect(body.items[0]).toMatchObject({ lineCount: 1, unitsOrdered: 10, unitsReceived: 0, supplier: { id: expect.any(String), name: expect.any(String) } });
  });

  it("opens a supplier by id, with recent purchases and its products page by page", async () => {
    const detail = await service.supplierDetail(org, suppliers[0].id);
    expect(detail.purchaseOrders).toHaveLength(5);
    expect(detail.totalPurchaseOrders).toBe(await db.purchaseOrder.count({ where: { orgId: org, supplierId: suppliers[0].id } }));
    expect(detail.supplier).toMatchObject({ id: suppliers[0].id, linkedProducts: 230 });
    const items = await everyPage((page) => service.supplierProducts(org, suppliers[0].id, page));
    expect(new Set(items.map((item) => item.productId)).size).toBe(230);
    expect((await service.supplierProducts(org, suppliers[0].id, 1, "especial")).items).toEqual([expect.objectContaining({ supplierSku: "COD-ESPECIAL", product: { sku: "SKU-008", name: "Peça fictícia 8", active: true } })]);
    expect((await service.supplierProducts(org, suppliers[0].id, 1, "SKU-23")).total).toBe(1);
  });

  it("refuses purchases and new links for an inactive supplier", async () => {
    const inactive = suppliers[37];
    await expect(service.create(org, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: inactive.id, lines: [{ productId: products[0].id, quantity: 1, unitCostCents: 1 }] })).rejects.toMatchObject({ status: 409 });
    await expect(service.linkProduct(org, inactive.id, { productId: products[0].id })).rejects.toMatchObject({ status: 409 });
    expect(await db.supplierProduct.count({ where: { supplierId: inactive.id } })).toBe(0);
  });

  it("names who received only from the same company", async () => {
    const user = await db.user.create({ data: { orgId: foreign, email: `${uuid()}@example.test`, role: "ADMIN", active: true } });
    await db.person.create({ data: { orgId: foreign, userId: user.id, name: "Pessoa alheia", role: "ADMIN" } as any });
    const created = await service.create(org, user.id, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: suppliers[2].id, lines: [{ productId: products[0].id, quantity: 4, unitCostCents: 100 }] });
    const received = await service.receive(org, user.id, created.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: created.lines[0].id, quantity: 1 }] });
    expect(received.receipts).toEqual([expect.objectContaining({ author: null, valueCents: 100, lines: [{ lineId: created.lines[0].id, quantity: 1 }] })]);
    expect(received.receipts[0]).not.toHaveProperty("actorUserId");
  });

  it("keeps companies apart in every list, search and detail", async () => {
    expect(await service.list(foreign, 1, {}, now)).toMatchObject({ total: 1, late: 1, items: [expect.objectContaining({ id: foreignOrder.id })] });
    for (const filter of [{ q: foreignOrder.id }, { supplierId: foreignSupplier.id }]) expect((await service.list(org, 1, filter, now)).total).toBe(0);
    expect((await service.suppliers(foreign)).total).toBe(1);
    await get(`purchase-orders/${foreignOrder.id}`).expect(404);
    await get(`suppliers/${foreignSupplier.id}`).expect(404);
    await get(`suppliers/${foreignSupplier.id}/products`).expect(404);
    await get(`suppliers/${suppliers[0].id}/products`, "ADMIN", foreign).expect(404);
  });
});
