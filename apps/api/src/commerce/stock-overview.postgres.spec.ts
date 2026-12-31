import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { join } from "path";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { CommerceController } from "./commerce.controller";
import { CommerceService } from "./commerce.service";
import { RestockController, RestockService } from "./restock";
import { LegacyStockMovementsController } from "./legacy-stock-movements";
import { StockOverviewController, StockOverviewService } from "./stock-overview";
import { StockAdjustmentsService } from "./stock-adjustments";
import { SalesOrdersService } from "./sales-orders";
import { PurchasesService } from "./purchases";
import { prismaQueryCounter } from "./prisma-query-counter";

// Comercial · Lote 3 — leituras do Estoque com dados fictícios e uma segunda empresa com os mesmos SKUs.
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.STOCK_OVERVIEW_TEST_DATABASE_URL === url ? describe : describe.skip)("Stock overview with isolated PostgreSQL", () => {
  let app: any, db: PrismaClient, stock: StockOverviewService, commerce: CommerceService, restock: RestockService;
  let count: ReturnType<typeof prismaQueryCounter>;
  const org = uuid(), foreign = uuid(), volume = uuid(), actor = uuid(), outsider = uuid();
  const orgs = [org, foreign, volume];
  const by: Record<string, any> = {};
  const all = { q: "", active: "all" as const };
  const plan = { windowDays: 30, reviewDays: 7, q: "", page: 1 };
  const moves = { page: 1, pageSize: 30, q: "" };
  const routes = () => ["products", "situations", `products/${by["SIM-001"].id}`, "restock", `restock/draft?productId=${by["SIM-001"].id}`, "movements"];
  const get = (path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer()).get("/commerce/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const post = (body: object, tenant = org) =>
    request(app.getHttpServer()).post("/commerce/movements").set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", "ADMIN").send(body);
  const everyPage = async <T,>(read: (page: number) => Promise<{ items: T[]; pages: number; total: number }>) => {
    const first = await read(1);
    const items = [...first.items];
    for (let page = 2; page <= first.pages; page += 1) items.push(...(await read(page)).items);
    expect(items).toHaveLength(first.total);
    return items;
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } }, log: [{ emit: "event", level: "query" }] });
    count = prismaQueryCounter(db);
    await db.organization.createMany({ data: orgs.map((id, i) => ({ id, name: `Empresa ${i}`, slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })) });
    await db.user.create({ data: { id: actor, orgId: org, email: `${actor}@example.test`, role: "ADMIN", active: true } });
    await db.user.create({ data: { id: outsider, orgId: foreign, email: `${outsider}@example.test`, role: "ADMIN", active: true } });
    await db.person.create({ data: { orgId: org, name: "Marina Fictícia", role: "ADMIN", userId: actor } as any });
    await db.person.create({ data: { orgId: foreign, name: "Pessoa de outra empresa", role: "ADMIN", userId: outsider } as any });
    const product = async (data: Record<string, unknown>, orgId = org) => {
      const created = await db.inventoryProduct.create({ data: { orgId, currency: "BRL", costCents: 400, saleCents: 1000, ...data } as any });
      if (orgId === org) by[created.sku] = created;
      return created;
    };
    // 45 abaixo do mínimo (2 páginas), 10 com folga, 3 inativos com mínimo, e um de cada tipo.
    for (let i = 1; i <= 45; i += 1) await product({ sku: `SIM-${String(i).padStart(3, "0")}`, name: `Produto ${String(i).padStart(3, "0")}`, onHand: i % 5 === 0 ? 0 : 3, minQuantity: 10 });
    for (let i = 1; i <= 10; i += 1) await product({ sku: `OK-${i}`, name: `Produto com folga ${i}`, onHand: 100, reservedQuantity: i <= 4 ? i : 0, damagedQuantity: i === 9 ? 2 : 0, minQuantity: 5 });
    for (let i = 1; i <= 3; i += 1) await product({ sku: `INA-${i}`, name: `Produto inativo ${i}`, onHand: 0, minQuantity: 50, active: false });
    await product({ sku: "PAI", name: "Linha", kind: "PARENT" });
    await product({ sku: "VAR-AZUL", name: "Linha", kind: "VARIANT", variant: "Azul", parentId: by.PAI.id, onHand: 40 });
    await product({ sku: "MAT", name: "Estanho", kind: "RAW_MATERIAL", rawMaterialUnit: "KG", onHand: 0, minQuantity: 2000 });
    const kit = (sku: string, componentId: string, quantity: number) => product({ sku, name: `Conjunto ${sku}`, kind: "KIT", kitComponents: { create: [{ componentId, quantity }] } });
    await kit("KIT-OK", by["OK-10"].id, 2);
    await kit("KIT-FALTA", by["SIM-001"].id, 4);
    await product({ sku: "SIM-001", name: "Produto alheio", onHand: 0, minQuantity: 7 }, foreign);
    // 40 dos 45 vêm do mesmo fornecedor; 2 de outro; 3 sem fornecedor com prazo.
    const supplier = await db.supplier.create({ data: { orgId: org, name: "Distribuidora Fictícia" } });
    const second = await db.supplier.create({ data: { orgId: org, name: "Casa Fictícia" } });
    by.supplier = supplier; by.second = second;
    await db.supplierProduct.createMany({
      data: Array.from({ length: 42 }, (_, i) => ({ orgId: org, supplierId: i < 40 ? supplier.id : second.id, productId: by[`SIM-${String(i + 1).padStart(3, "0")}`].id, leadTimeDays: 5 })),
    });
    const module = await Test.createTestingModule({
      controllers: [StockOverviewController, LegacyStockMovementsController, RestockController, CommerceController],
      providers: [StockOverviewService, RestockService, CommerceService, { provide: PrismaService, useValue: db }],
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
    [stock, commerce, restock] = [module.get(StockOverviewService), module.get(CommerceService), module.get(RestockService)];
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: orgs } };
    await db.auditEvent.deleteMany({ where });
    for (const table of ["stockMovement", "stockAdjustmentLine", "stockAdjustment", "salesReturnLine", "salesReturn", "productCostRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "shipmentLine", "shipment", "stockReservation", "salesOrderLine", "salesOrder", "inventoryKitWithdrawal", "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent", "serviceOrder", "customer"])
      await (db as any)[table].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, parentId: { not: null } } });
    await db.inventoryProduct.deleteMany({ where });
    await db.person.deleteMany({ where });
    await db.user.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: orgs } } });
    await db.$disconnect();
  }, 120_000);

  it("requires an administrator of the company on every route and refuses invalid filters", async () => {
    for (const path of routes()) {
      await request(app.getHttpServer()).get("/commerce/stock/" + path).expect(401);
      for (const role of ["MANAGER", "STAFF", "VIEWER"]) await get("stock/" + path, role).expect(403);
      await get("stock/" + path).expect(200);
    }
    for (const path of [
      "products?page=0", "products?page=x", "products?situation=tudo", "products?active=talvez", "products?categoryId=x", `products?q=${"a".repeat(121)}`,
      "products/x", "restock?windowDays=3", "restock?view=OK", "restock?supplier=x", "restock/draft", "restock/draft?productId=x", `restock/draft?productId=${by["SIM-001"].id}&supplierId=${by.supplier.id}`, `restock/draft?productId=${by["SIM-001"].id}&windowDays=3`, "movements?pageSize=500", "movements?direction=UP", "movements?origin=x", "movements?productId=x", "movements?days=0",
    ]) await get("stock/" + path).expect(400);
  });

  it("drafts a purchase for one product or a whole active supplier, never for another company", async () => {
    const plan = await stock.restockPlan(org, { windowDays: 30, reviewDays: 7, q: "", supplier: by.supplier.id, page: 1 });
    const draft = await stock.restockDraft(org, { supplierId: by.supplier.id }, 30);
    expect(draft.total).toBe(plan.suppliers.find((item) => item.key === by.supplier.id)!.toBuy);
    expect(draft.items).toHaveLength(draft.total);
    expect(draft.items.slice(0, plan.items.length).map((item) => [item.productId, item.suggestedQuantity])).toEqual(plan.items.filter((item) => item.suggestedQuantity > 0).map((item) => [item.productId, item.suggestedQuantity]));
    expect((await stock.restockDraft(org, { productId: by["SIM-001"].id }, 30)).items).toEqual([expect.objectContaining({ sku: "SIM-001", supplierId: by.supplier.id, supplierName: "Distribuidora Fictícia" })]);
    expect(await stock.restockDraft(org, { productId: by["INA-1"].id }, 30)).toEqual({ total: 0, items: [] });
    for (const target of [{ supplierId: by.supplier.id }, { productId: by["SIM-001"].id }]) expect(await stock.restockDraft(foreign, target, 30)).toEqual({ total: 0, items: [] });
    await db.supplier.update({ where: { id: by.supplier.id }, data: { active: false } });
    try {
      expect(await stock.restockDraft(org, { supplierId: by.supplier.id }, 30)).toEqual({ total: 0, items: [] });
      expect((await stock.restockDraft(org, { productId: by["SIM-001"].id }, 30)).items[0]).toMatchObject({ supplierId: null, supplierName: null });
    } finally {
      await db.supplier.update({ where: { id: by.supplier.id }, data: { active: true } });
    }
  });

  it("filters the whole catalog, not the page, and the counts match every page of each filter", async () => {
    const totals = await stock.situations(org, all);
    // Sem saldo: 9 simples + 3 inativos + matéria-prima + kit que não monta. Produto pai não tem saldo próprio.
    expect(totals).toEqual({ all: 63, restock: 45, out: 14, reserved: 4, damaged: 1 });
    for (const situation of ["restock", "out", "reserved", "damaged"] as const) {
      const items = await everyPage((page) => stock.products(org, page, all, situation));
      expect(items).toHaveLength(totals[situation]);
      expect(new Set(items.map((item) => item.id)).size).toBe(totals[situation]);
    }
    const out = (await everyPage((page) => stock.products(org, page, all, "out"))).map((item) => item.sku);
    expect(out).toEqual(expect.arrayContaining(["MAT", "KIT-FALTA", "SIM-005", "INA-1"]));
    for (const sku of ["KIT-OK", "PAI", "VAR-AZUL"]) expect(out).not.toContain(sku);
    // O recorte por cadastro e por busca vale para a lista e para as contagens.
    expect(await stock.situations(org, { q: "", active: "inactive" })).toEqual({ all: 3, restock: 0, out: 3, reserved: 0, damaged: 0 });
    expect(await stock.situations(org, { q: "sim-04", active: "active" })).toMatchObject({ all: 6, restock: 6, out: 2 });
    expect((await stock.products(org, 1, { q: "sim-04", active: "active" }, "out")).items.map((item) => item.sku)).toEqual(["SIM-040", "SIM-045"]);
  });

  it("keeps the shared catalog list unchanged for the other screens", async () => {
    const list = (await get("products?page=1").expect(200)).body;
    expect(Object.keys(list).sort()).toEqual(["items", "page", "pages", "total"]);
    expect(list.total).toBe(63);
    expect((await get("products?q=INA-").expect(200)).body.total).toBe(3);
  });

  it("opens any product by id, on any page of the list and after it is renamed", async () => {
    const last = (await stock.products(org, 3, all)).items.at(-1)!;
    expect((await stock.products(org, 1, all)).items.some((item) => item.id === last.id)).toBe(false);
    expect((await stock.product(org, last.id)).product).toEqual(last);
    const moved = by["SIM-030"].id;
    await db.inventoryProduct.update({ where: { id: moved }, data: { name: "Zzz renomeado" } });
    expect((await stock.product(org, moved)).product.name).toBe("Zzz renomeado");
    const kit = await stock.product(org, by["KIT-FALTA"].id);
    expect(kit).toMatchObject({ product: { availableKits: 0, components: [{ sku: "SIM-001", quantity: 4 }] }, restock: null });
    // A sugestão do detalhe é a mesma da lista de reposição.
    const listed = (await restock.suggestions(org)).items.find((item) => item.sku === "SIM-001");
    expect((await stock.product(org, by["SIM-001"].id)).restock).toEqual(listed);
    expect((await stock.product(org, by["INA-1"].id)).restock).toBeNull();
  });

  it("leaves inactive products out of restock without changing the contract read by Purchases and Luma", async () => {
    const report = (await get("restock?windowDays=30&reviewDays=7").expect(200)).body;
    expect(Object.keys(report).sort()).toEqual(["automaticPurchases", "demandDefinition", "formula", "generatedAt", "items", "reviewDays", "windowDays"]);
    expect(Object.keys(report.items[0]).sort()).toEqual([
      "available", "costCents", "coverageDays", "dailyAverage", "damagedQuantity", "leadTimeDays", "minQuantity", "name", "onHand", "openPurchaseUnits",
      "productId", "reasons", "reservedQuantity", "sku", "status", "suggestedQuantity", "supplierId", "supplierName", "target",
    ]);
    // Todos os simples e variações ativos continuam na resposta, com ou sem sugestão.
    expect(report.items).toHaveLength(56);
    expect(report.items.some((item: any) => item.sku.startsWith("INA-"))).toBe(false);
    await db.inventoryProduct.update({ where: { id: by["INA-1"].id }, data: { active: true } });
    expect((await restock.suggestions(org)).items.find((item) => item.sku === "INA-1")).toMatchObject({ suggestedQuantity: 50 });
    await db.inventoryProduct.update({ where: { id: by["INA-1"].id }, data: { active: false } });
    expect((await restock.suggestions(org)).items.some((item) => item.sku === "INA-1")).toBe(false);
  });

  it("groups every suggestion by supplier before paging", async () => {
    const first = await stock.restockPlan(org, plan);
    expect(first).toMatchObject({ total: 45, pages: 2, totals: { restock: 45 } });
    // O grupo tem 40 itens, embora a página mostre 30.
    expect(first.items).toHaveLength(30);
    expect(first.suppliers.map((group) => [group.name, group.items])).toEqual([["Distribuidora Fictícia", 40], ["Casa Fictícia", 2], [null, 3]]);
    const items = await everyPage((page) => stock.restockPlan(org, { ...plan, page }));
    expect(new Set(items.map((item) => item.productId)).size).toBe(45);
    // Quem é do mesmo fornecedor fica junto, também na virada da página.
    expect(items.map((item) => item.supplierName).filter((name, i, list) => name !== list[i - 1])).toEqual(["Distribuidora Fictícia", "Casa Fictícia", null]);
    for (const group of first.suppliers) {
      const own = items.filter((item) => (item.supplierId ?? "none") === group.key);
      expect(group.units).toBe(own.reduce((sum, item) => sum + item.suggestedQuantity, 0));
      expect(group.costCents).toBe(own.reduce((sum, item) => sum + item.suggestedQuantity * 400, 0));
    }
    const chosen = await stock.restockPlan(org, { ...plan, supplier: by.second.id });
    expect([chosen.total, chosen.suppliers.length]).toEqual([2, 3]);
    expect((await stock.restockPlan(org, { ...plan, supplier: "none" })).total).toBe(3);
    // A busca alcança um item que está fora da primeira página.
    expect(first.items.some((item) => item.sku === "SIM-045")).toBe(false);
    expect((await stock.restockPlan(org, { ...plan, q: "sim-045" })).items.map((item) => item.sku)).toEqual(["SIM-045"]);
    expect((await stock.restockPlan(org, { ...plan, view: "minimum" })).total).toBe(first.totals.minimum);
  });

  it("shows who moved, why and from where, for each origin created by the real flows", async () => {
    const sales = new SalesOrdersService(db as any, {} as any), purchases = new PurchasesService(db as any), adjustments = new StockAdjustmentsService(db as any);
    const [sold, bought] = [by["OK-5"].id, by["OK-6"].id];
    const order: any = await sales.create(org, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", lines: [{ productId: sold, quantity: 2 }] } as any);
    await sales.fulfill(org, actor, order.id);
    await sales.returnOrder(org, actor, order.id, { entryKey: "rt-" + uuid(), reason: "Troca", lines: [{ orderLineId: order.lines[0].id, quantity: 1, condition: "SELLABLE" }] } as any);
    const purchase: any = await purchases.create(org, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: by.supplier.id, lines: [{ productId: bought, quantity: 5, unitCostCents: 400 }] } as any);
    await purchases.receive(org, actor, purchase.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: purchase.lines[0].id, quantity: 5 }] } as any);
    await adjustments.damage(org, actor, { entryKey: "dm-" + uuid(), kind: "MARK_DAMAGED", productId: bought, quantity: 1, reason: "Embalagem" } as any);
    await commerce.withdrawKit(org, actor, by["KIT-OK"].id, { entryKey: "kt-" + uuid(), quantity: 1, reason: "Uso interno" } as any);
    const customer = await db.customer.create({ data: { orgId: org, name: "Cliente", phone: "11900000301" } });
    const service = await db.serviceOrder.create({ data: { orgId: org, customerId: customer.id, title: "O.S." } });
    await commerce.move(org, actor, { productId: bought, direction: "OUT", quantity: 1, reason: "Peça da O.S.", serviceOrderId: service.id, entryKey: uuid() } as any);
    await commerce.move(org, outsider, { productId: bought, direction: "IN", quantity: 1, reason: "Entrada avulsa", entryKey: uuid() } as any);

    const expected = { SALE: order.id, RETURN: order.id, PURCHASE: purchase.id, SERVICE_ORDER: service.id, ADJUSTMENT: null, KIT: by["KIT-OK"].id, MANUAL: null } as const;
    let sum = 0;
    for (const [origin, id] of Object.entries(expected) as Array<[keyof typeof expected, string | null]>) {
      const page = await stock.movements(org, { ...moves, origin });
      expect(page.total).toBeGreaterThan(0);
      expect(page.items.every((item) => item.origin.type === origin && item.origin.id === id)).toBe(true);
      sum += page.total;
    }
    // Cada movimento pertence a uma origem só.
    expect((await stock.movements(org, moves)).total).toBe(sum);
    expect((await stock.movements(org, { ...moves, origin: "SALE" })).items[0]).toMatchObject({ author: "Marina Fictícia", direction: "OUT", product: { sku: "OK-5" } });
    expect((await stock.movements(org, { ...moves, origin: "ADJUSTMENT" })).items[0].origin.adjustment).toBe("MARK_DAMAGED");
    // Um autor que não é desta empresa não tem o nome revelado.
    expect((await stock.movements(org, { ...moves, origin: "MANUAL" })).items[0].author).toBeNull();
    expect(JSON.stringify(await stock.movements(org, moves))).not.toContain("outra empresa");
  });

  it("reaches the history beyond 50 movements, in order and without repetition", async () => {
    const productId = by["OK-7"].id;
    const start = Date.now() - 100 * 86_400_000;
    await db.stockMovement.createMany({
      data: Array.from({ length: 130 }, (_, i) => ({
        orgId: org, productId, direction: i % 3 ? "IN" : "OUT", quantity: i + 1, reason: i === 0 ? "Primeiro lançamento" : "Carga fictícia", actorUserId: actor, entryKey: uuid(),
        // Mesmo instante em blocos de 10: a ordem não pode depender só do horário.
        createdAt: new Date(start + Math.floor(i / 10) * 86_400_000),
      })),
    });
    const items = await everyPage((page) => stock.movements(org, { ...moves, productId, page }));
    expect(items).toHaveLength(130);
    expect(new Set(items.map((item) => item.id)).size).toBe(130);
    expect(items.map((item) => item.createdAt.getTime())).toEqual(items.map((item) => item.createdAt.getTime()).sort((a, b) => b - a));
    expect((await stock.movements(org, { ...moves, productId, direction: "OUT" })).total).toBe(44);
    // A busca encontra o registro mais antigo; o período corta pelo dia.
    expect((await stock.movements(org, { ...moves, q: "primeiro lanç" })).items).toHaveLength(1);
    expect((await stock.movements(org, { ...moves, q: "ok-7" })).total).toBe(130);
    expect((await stock.movements(org, { ...moves, productId, days: 1 })).total).toBe(0);
    expect((await stock.movements(org, { ...moves, productId, days: 90 })).total).toBeLessThan(130);
  });

  it("answers exactly what the web validates, with the schemas the web uses", async () => {
    // Caminho em variável: o esquema é da Web e não entra na compilação da API.
    const web = jest.requireActual(join(__dirname, "../../../web/shared/commerce"));
    const read = async (path: string) => (await get(path).expect(200)).body;
    const list = web.productsSchema.parse(await read("stock/products?active=all"));
    expect(new Set(list.items.map((item: any) => item.kind)).size).toBeGreaterThan(1);
    for (const sku of ["SIM-001", "KIT-OK", "KIT-FALTA", "MAT", "PAI", "VAR-AZUL", "INA-1"]) web.stockProductSchema.parse(await read(`stock/products/${by[sku].id}`));
    web.stockSituationsSchema.parse(await read("stock/situations"));
    expect(web.stockRestockSchema.parse(await read("stock/restock?view=minimum")).items.length).toBeGreaterThan(0);
    for (const origin of web.stockMovementOrigin.options) expect(web.stockMovementsSchema.parse(await read(`stock/movements?origin=${origin}`)).items.length).toBeGreaterThan(0);
    // Compras e Luma continuam lendo a resposta com o esquema de antes.
    expect(web.restockSchema.parse(await read("restock?windowDays=30&reviewDays=7")).items).toHaveLength(56);
  });

  it("answers the last valid page, with the same filters, when the requested one no longer exists", async () => {
    // Produtos: 45 a repor em 2 páginas. Entradas tiram 15 do filtro, e a página 2 deixa de existir.
    const filter = { q: "SIM-", active: "active" as const };
    const before = await stock.products(org, 2, filter, "restock");
    expect([before.page, before.pages, before.items.length]).toEqual([2, 2, 15]);
    for (const item of before.items) await post({ productId: item.id, direction: "IN", quantity: 50, reason: "Reposição da página", entryKey: uuid() }).expect(201);
    const after = (await get("stock/products?page=2&q=SIM-&active=active&situation=restock").expect(200)).body;
    expect([after.page, after.pages, after.total]).toEqual([1, 1, 30]);
    expect(after.items.map((item: any) => item.id)).toEqual((await stock.products(org, 1, filter, "restock")).items.map((item) => item.id));
    // Alteração de cadastro: inativar esvazia o filtro; sem resultado, a resposta é a página 1 vazia.
    await db.inventoryProduct.update({ where: { id: by["OK-10"].id }, data: { active: false } });
    expect(await stock.products(org, 4, { q: "OK-10", active: "active" })).toMatchObject({ items: [], total: 0, page: 1, pages: 1 });
    await db.inventoryProduct.update({ where: { id: by["OK-10"].id }, data: { active: true } });
    // Reposição: as mesmas entradas reduziram o plano a uma página; busca e fornecedor continuam valendo.
    const plan2 = await stock.restockPlan(org, { ...plan, page: 2 });
    expect([plan2.page, plan2.pages, plan2.items.length]).toEqual([1, 1, plan2.total]);
    const chosen = await stock.restockPlan(org, { ...plan, supplier: by.supplier.id, q: "SIM-0", page: 9 });
    expect(chosen.page).toBe(chosen.pages);
    expect(chosen.items.length).toBeGreaterThan(0);
    expect(chosen.items.every((item) => item.supplierId === by.supplier.id)).toBe(true);
    // Movimentos: a última página do mesmo recorte, inclusive parcial.
    const productId = by["OK-7"].id;
    const last = await stock.movements(org, { ...moves, productId, page: 99 });
    expect([last.page, last.pages, last.items.length, last.total]).toEqual([5, 5, 10, 130]);
    expect(last).toEqual(await stock.movements(org, { ...moves, productId, page: 5 }));
    const short = (await get(`stock/movements?productId=${productId}&days=90&page=5`).expect(200)).body;
    expect(short.page).toBe(short.pages);
    expect(short.items.length).toBeGreaterThan(0);
  });

  it("keeps the previous web reading the history while API and web are published apart", async () => {
    await request(app.getHttpServer()).get("/commerce/movements").expect(401);
    await get("movements", "MANAGER").expect(403);
    const old = (await get("movements").expect(200)).body;
    expect(old).toHaveLength(50);
    // Formato lido pela Web anterior; os registros são os da primeira página do histórico novo.
    expect(Object.keys(old[0]).sort()).toEqual(["bucket", "createdAt", "direction", "id", "product", "productId", "quantity", "reason", "serviceOrderId"]);
    expect(old.map((item: any) => item.id)).toEqual((await stock.movements(org, { ...moves, pageSize: 50 })).items.map((item) => item.id));
    const service = (await stock.movements(org, { ...moves, origin: "SERVICE_ORDER" })).items[0];
    expect(old.find((item: any) => item.id === service.id)?.serviceOrderId).toBe(service.origin.id);
    expect(old.every((item: any) => item.id === service.id || item.serviceOrderId === null)).toBe(true);
    // A Web nova reconhece a API pela recusa sem sessão: 401 na rota que existe, 404 na que a API anterior não tem.
    await request(app.getHttpServer()).get("/commerce/stock/movements").expect(401);
    await request(app.getHttpServer()).get("/commerce/stock/rota-que-nao-existe").expect(404);
  });

  it("never crosses companies, even with the same SKU or a known id", async () => {
    await get(`stock/products/${by["SIM-001"].id}`, "ADMIN", foreign).expect(404);
    const other = (await get("stock/products?q=SIM-001", "ADMIN", foreign).expect(200)).body;
    expect(other.items.map((item: any) => item.name)).toEqual(["Produto alheio"]);
    expect((await get("stock/situations", "ADMIN", foreign).expect(200)).body).toEqual({ all: 1, restock: 1, out: 1, reserved: 0, damaged: 0 });
    expect((await get("stock/restock", "ADMIN", foreign).expect(200)).body).toMatchObject({ total: 1, suppliers: [{ key: "none", items: 1 }] });
    expect((await get(`stock/restock?supplier=${by.supplier.id}`, "ADMIN", foreign).expect(200)).body.total).toBe(0);
    expect((await get("stock/movements", "ADMIN", foreign).expect(200)).body.total).toBe(0);
    expect((await get(`stock/movements?productId=${by["OK-7"].id}`, "ADMIN", foreign).expect(200)).body.total).toBe(0);
  });

  it("keeps balance, history and counts consistent under concurrent exits and reads", async () => {
    const productId = by["OK-8"].id;
    const out = (entryKey: string) => post({ productId, direction: "OUT", quantity: 10, reason: "Saída concorrente", entryKey });
    const repeated = uuid();
    const [replies, reads] = await Promise.all([
      // 14 saídas de 10 para 100 em estoque; três delas são a mesma tentativa reenviada.
      Promise.all([...Array.from({ length: 12 }, () => uuid()), repeated, repeated, repeated].map(out)),
      Promise.all(Array.from({ length: 6 }, () => stock.product(org, productId))),
    ]);
    const saved = new Set(replies.filter((reply) => reply.status === 201).map((reply) => reply.body.id));
    expect(replies.every((reply) => reply.status === 201 || reply.status === 400)).toBe(true);
    expect(saved.size).toBe(10);
    expect(reads.every(({ product }) => product.onHand >= 0 && product.onHand <= 100 && product.onHand % 10 === 0)).toBe(true);
    expect((await stock.product(org, productId)).product.onHand).toBe(0);
    expect((await stock.movements(org, { ...moves, productId })).total).toBe(10);
    expect((await stock.products(org, 1, { q: "OK-8", active: "active" }, "out")).total).toBe(1);
    await post({ productId, direction: "IN", quantity: 1, reason: "Outra empresa", entryKey: uuid() }, foreign).expect(404);
  });

  it("answers a large catalog with a bounded number of queries and a small response", async () => {
    const [products, movements] = [5_000, 40_000];
    const ids = Array.from({ length: products }, () => uuid());
    for (let i = 0; i < products; i += 1_000)
      await db.inventoryProduct.createMany({
        data: ids.slice(i, i + 1_000).map((id, j) => ({ id, orgId: volume, sku: `V-${String(i + j).padStart(5, "0")}`, name: `Volume ${String(i + j).padStart(5, "0")}`, currency: "BRL", onHand: (i + j) % 20, minQuantity: 8, costCents: 100 })),
      });
    for (let i = 0; i < movements; i += 5_000)
      await db.stockMovement.createMany({
        data: Array.from({ length: 5_000 }, (_, j) => ({ orgId: volume, productId: ids[(i + j) % products], direction: "OUT", quantity: 1, reason: "Carga", actorUserId: actor, entryKey: uuid(), createdAt: new Date(Date.now() - (i + j) * 60_000) })),
      });
    const reads: Array<[string, number, () => Promise<unknown>]> = [
      ["lista", 4, () => stock.products(volume, 100, all)],
      ["situações", 14, () => stock.situations(volume, all)],
      ["a repor, página 50", 9, () => stock.products(volume, 50, all, "restock")],
      ["produto", 8, () => stock.product(volume, ids[4_999])],
      ["reposição", 7, () => stock.restockPlan(volume, plan)],
      ["movimentos, página 1.000", 7, () => stock.movements(volume, { ...moves, page: 1_000 })],
      ["movimentos de um produto", 7, () => stock.movements(volume, { ...moves, productId: ids[7] })],
    ];
    for (const [name, limit, read] of reads) {
      const started = performance.now();
      const { result, queries } = await count(read);
      const ms = Math.round(performance.now() - started), kb = Math.round(JSON.stringify(result).length / 1024);
      console.log(`estoque ${products} produtos, ${movements} movimentos | ${name}: ${ms} ms, ${queries} consultas SQL, ${kb} KB`);
      expect(queries).toBeLessThanOrEqual(limit);
      expect(kb).toBeLessThan(40);
      expect(ms).toBeLessThan(5_000);
    }
    const whole = JSON.stringify(await restock.suggestions(volume)).length / 1024;
    console.log(`estoque | resposta anterior do radar: ${Math.round(whole)} KB`);
    expect(whole).toBeGreaterThan(1_000);
  }, 180_000);
});
