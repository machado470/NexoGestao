import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { ProductCategoriesController, ProductCategoriesService, normalizeCategoryName } from "./product-categories";
import { ProductCatalogController, ProductCatalogService } from "./product-catalog";
import { SalesOrdersController, SalesOrdersService, UNCATEGORIZED_LABEL } from "./sales-orders";
import { CommerceService } from "./commerce.service";
import { packageEstimate, validatePhysical } from "./product-physical";
import { PrismaService } from "../prisma/prisma.service";
import { FinanceService } from "../finance/finance.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("catalog helpers (ECOM-01/11)", () => {
  it("normalizes category names without accents, case or extra spaces", () => {
    expect(normalizeCategoryName("  Material   Elétrico ")).toBe("MATERIAL ELETRICO");
    expect(normalizeCategoryName("material eletrico")).toBe(normalizeCategoryName("Material Elétrico"));
  });

  it("validates weight and all-or-nothing dimensions by product kind", () => {
    const none = { weightGrams: null, lengthMm: null, widthMm: null, heightMm: null };
    expect(validatePhysical("SIMPLE", none)).toEqual([]);
    expect(validatePhysical("SIMPLE", { weightGrams: 250, lengthMm: 100, widthMm: 50, heightMm: 20 })).toEqual([]);
    expect(validatePhysical("SIMPLE", { ...none, lengthMm: 100 }).join()).toMatch(/juntos/);
    expect(validatePhysical("SIMPLE", { ...none, weightGrams: 0 }).join()).toMatch(/Peso/);
    expect(validatePhysical("SIMPLE", { ...none, weightGrams: 1_000_001 }).join()).toMatch(/Peso/);
    expect(validatePhysical("SIMPLE", { weightGrams: null, lengthMm: 10_001, widthMm: 1, heightMm: 1 }).join()).toMatch(/Dimensões/);
    expect(validatePhysical("PARENT", { ...none, weightGrams: 10 }).join()).toMatch(/pai/);
    expect(validatePhysical("RAW_MATERIAL", { ...none, weightGrams: 10 }).join()).toMatch(/Matéria-prima/);
  });

  it("estimates the package of pending units, expanding kits without own data and listing gaps", () => {
    const item = (sku: string, weightGrams: number | null, dims: [number, number, number] | null) => ({
      sku, weightGrams, lengthMm: dims?.[0] ?? null, widthMm: dims?.[1] ?? null, heightMm: dims?.[2] ?? null,
    });
    const estimate = packageEstimate([
      { ...item("CABO", 200, [100, 100, 50]), pending: 3, kind: "SIMPLE", components: [] },
      { ...item("JA-ENVIADO", 999, [1, 1, 1]), pending: 0, kind: "SIMPLE", components: [] },
      {
        ...item("KIT", null, null), pending: 2, kind: "KIT",
        components: [{ ...item("PLUGUE", 50, [40, 30, 20]), quantityPerKit: 2 }, { ...item("FITA", null, null), quantityPerKit: 1 }],
      },
      { ...item("KIT-EMBALADO", 1500, [300, 200, 100]), pending: 1, kind: "KIT", components: [{ ...item("X", null, null), quantityPerKit: 9 }] },
    ]);
    expect(estimate).toEqual({
      units: 6,
      weightGrams: 3 * 200 + 2 * 2 * 50 + 1500,
      volumeCm3: 3 * 500 + 4 * 24 + 6000,
      maxSideMm: 300,
      complete: false,
      missingWeight: ["FITA"],
      missingDimensions: ["FITA"],
    });
    expect(packageEstimate([{ ...item("CABO", 200, [100, 100, 50]), pending: 1, kind: "SIMPLE", components: [] }]).complete).toBe(true);
    expect(packageEstimate([]).complete).toBe(false);
    expect(packageEstimate([{ ...item("SEM-DADOS", null, null), pending: 2, kind: "SIMPLE", components: [] }])).toMatchObject({
      weightGrams: null, volumeCm3: null, maxSideMm: null, complete: false, missingWeight: ["SEM-DADOS"],
    });
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.CATALOG_CATEGORIES_TEST_DATABASE_URL === url ? describe : describe.skip)("Categories, ABC by category and package data with isolated PostgreSQL (ECOM-01/11/15)", () => {
  let app: any, db: PrismaClient, sales: SalesOrdersService, commerce: CommerceService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const cat: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer())[method]("/commerce/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const product = (id: string) => db.inventoryProduct.findUniqueOrThrow({ where: { id } });
  const edit = async (id: string, body: Record<string, unknown>, tenant = org) =>
    call("post", `products/${id}/edit`, "ADMIN", tenant).send({ expectedVersion: (await product(id)).version, ...body });
  const order = async (lines: Array<{ product: any; quantity: number; price: number; cost: number; returned?: number }>, status = "FULFILLED") => {
    const subtotal = lines.reduce((n, l) => n + l.quantity * l.price, 0);
    const o = await db.salesOrder.create({
      data: {
        orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: subtotal, totalCents: subtotal, actorUserId: actor,
        status: status as any, fulfilledAt: status === "FULFILLED" ? new Date("2026-11-10T15:00:00Z") : null,
      },
    });
    await db.salesOrderLine.createMany({
      data: lines.map((l) => ({
        orgId: org, salesOrderId: o.id, productId: l.product.id, sku: l.product.sku, name: l.product.name, quantity: l.quantity,
        unitPriceCents: l.price, unitCostCents: l.cost, totalCents: l.quantity * l.price,
        shippedQuantity: status === "FULFILLED" ? l.quantity : 0, returnedQuantity: l.returned ?? 0,
      })),
    });
    return o;
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })),
    });
    sales = new SalesOrdersService(db as any, {} as any);
    commerce = new CommerceService(db as any);
    const module = await Test.createTestingModule({
      controllers: [ProductCategoriesController, ProductCatalogController, SalesOrdersController],
      providers: [
        ProductCategoriesService, ProductCatalogService, SalesOrdersService,
        { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} },
      ],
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
    await db.auditEvent.deleteMany({ where });
    await db.productCostRevision.deleteMany({ where });
    await db.salesOrderLine.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.productImport.deleteMany({ where });
    await db.kitCompositionRevisionComponent.deleteMany({ where });
    await db.kitCompositionRevision.deleteMany({ where });
    await db.inventoryKitComponent.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, kind: "VARIANT" } });
    await db.inventoryProduct.deleteMany({ where });
    await db.productCategory.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("creates categories idempotently, refuses accent/case duplicates and audits create/rename/deactivate", async () => {
    cat.eletrica = (await call("post", "product-categories").send({ name: "  Material   Elétrico " }).expect(201)).body;
    expect(cat.eletrica).toMatchObject({ name: "Material Elétrico", normalizedName: "MATERIAL ELETRICO", active: true, version: 0 });
    // Same name again: same category (idempotent replay).
    expect((await call("post", "product-categories").send({ name: "Material Elétrico" }).expect(201)).body.id).toBe(cat.eletrica.id);
    // Same key, different spelling: conflict pointing to the existing one.
    const dup = await call("post", "product-categories").send({ name: "material eletrico" }).expect(409);
    expect(dup.body.message).toContain('"Material Elétrico"');
    // Concurrent creation of the same new category yields a single row.
    const racing = await Promise.all([1, 2, 3].map(() => call("post", "product-categories").send({ name: "Iluminação" })));
    expect(racing.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(racing.map((r) => r.body.id)).size).toBe(1);
    cat.luz = racing[0].body;
    cat.ferramentas = (await call("post", "product-categories").send({ name: "Ferramentas" }).expect(201)).body;
    await call("post", "product-categories").send({ name: "=HYPERLINK(1)" }).expect(400);
    await call("post", "product-categories").send({ name: "x" }).expect(400);
    // Rename with optimistic concurrency.
    const renamed = (await call("post", `product-categories/${cat.ferramentas.id}/edit`).send({ expectedVersion: 0, name: "Ferramentas manuais" }).expect(201)).body;
    expect(renamed).toMatchObject({ name: "Ferramentas manuais", version: 1 });
    await call("post", `product-categories/${cat.ferramentas.id}/edit`).send({ expectedVersion: 0, active: false }).expect(409);
    await call("post", `product-categories/${cat.ferramentas.id}/edit`).send({ expectedVersion: 1, name: "iluminacao" }).expect(409);
    await call("post", `product-categories/${cat.ferramentas.id}/edit`).send({ expectedVersion: 1, active: false }).expect(201);
    const inactiveAgain = await call("post", "product-categories").send({ name: "Ferramentas Manuais" }).expect(409);
    expect(inactiveAgain.body.message).toMatch(/inativa/);
    const audit = await db.auditEvent.findMany({ where: { orgId: org, entityType: "ProductCategory" }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => a.action).sort()).toEqual([
      "PRODUCT_CATEGORY_CREATED", "PRODUCT_CATEGORY_CREATED", "PRODUCT_CATEGORY_CREATED", "PRODUCT_CATEGORY_UPDATED", "PRODUCT_CATEGORY_UPDATED",
    ]);
    expect(audit.find((a) => (a.metadata as any)?.changes?.name)?.metadata).toMatchObject({
      changes: { name: { before: "Ferramentas", after: "Ferramentas manuais" } },
    });
    const list = (await call("get", "product-categories").expect(200)).body;
    // Tree order (by full path) since ECOM-01 hierarchy; inactive categories stay flagged.
    expect(list.map((c: any) => [c.name, c.active])).toEqual([["Ferramentas manuais", false], ["Iluminação", true], ["Material Elétrico", true]]);
  });

  it("is ADMIN-only and isolated: foreign categories are invisible, not editable and not assignable", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
      await call("get", "product-categories", role).expect(403);
      await call("post", "product-categories", role).send({ name: "Nova" }).expect(403);
    }
    expect((await call("get", "product-categories", "ADMIN", foreign).expect(200)).body).toEqual([]);
    await call("post", `product-categories/${cat.luz.id}/edit`, "ADMIN", foreign).send({ expectedVersion: 0, name: "Roubada" }).expect(404);
    const foreignCategory = (await call("post", "product-categories", "ADMIN", foreign).send({ name: "Iluminação" }).expect(201)).body;
    expect(foreignCategory.id).not.toBe(cat.luz.id);
    const mine = await db.inventoryProduct.create({ data: { orgId: org, sku: "ISOLADO", name: "Isolado", currency: "BRL" } });
    expect((await edit(mine.id, { categoryId: foreignCategory.id })).status).toBe(404);
    // The composite FK refuses a cross-tenant category even when written directly.
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "categoryId" = ${foreignCategory.id} WHERE id = ${mine.id}`).rejects.toThrow(/foreign key/);
    await db.inventoryProduct.delete({ where: { id: mine.id } });
  });

  it("assigns categories, weight and dimensions on edit and creation, with audit and database CHECKs", async () => {
    p.cabo = await commerce.createProduct(org, {
      sku: "CABO", name: "Cabo 2,5 mm", expectedCurrency: "BRL", minQuantity: 0, costCents: 400, saleCents: 1000,
      categoryId: cat.eletrica.id, weightGrams: 200, lengthMm: 100, widthMm: 100, heightMm: 50,
    } as any, actor);
    expect(p.cabo).toMatchObject({ categoryId: cat.eletrica.id, weightGrams: 200, lengthMm: 100 });
    await expect(commerce.createProduct(org, {
      sku: "OUTRO", name: "Outro", expectedCurrency: "BRL", minQuantity: 0, costCents: 0, saleCents: 0, categoryId: cat.ferramentas.id,
    } as any, actor)).rejects.toThrow(/inativa/);
    await expect(commerce.createProduct(org, {
      sku: "OUTRO", name: "Outro", expectedCurrency: "BRL", minQuantity: 0, costCents: 0, saleCents: 0, lengthMm: 10,
    } as any, actor)).rejects.toThrow(/juntos/);
    p.plugue = await db.inventoryProduct.create({ data: { orgId: org, sku: "PLUGUE", name: "Plugue", currency: "BRL", costCents: 100, saleCents: 500 } });
    const edited = (await edit(p.plugue.id, { categoryId: cat.eletrica.id, weightGrams: 50, lengthMm: 40, widthMm: 30, heightMm: 20 }).then((r) => r)).body;
    expect(edited).toMatchObject({ categoryId: cat.eletrica.id, weightGrams: 50, heightMm: 20, version: 1 });
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: p.plugue.id, action: "INVENTORY_PRODUCT_UPDATED" } });
    expect((audit.metadata as any).changes).toMatchObject({
      categoryId: { before: null, after: cat.eletrica.id }, weightGrams: { before: null, after: 50 },
    });
    expect((await edit(p.plugue.id, { lengthMm: null })).status).toBe(400); // partial dimensions
    expect((await edit(p.plugue.id, { weightGrams: 0 })).status).toBe(400);
    expect((await edit(p.plugue.id, { categoryId: cat.ferramentas.id })).status).toBe(409); // inactive category
    expect((await edit(p.plugue.id, { categoryId: "nao-e-uuid" })).status).toBe(400);
    // Clearing works; an inactive category already assigned is kept on unrelated edits.
    expect((await edit(p.plugue.id, { weightGrams: null, lengthMm: null, widthMm: null, heightMm: null })).body).toMatchObject({ weightGrams: null, lengthMm: null });
    expect((await edit(p.plugue.id, { weightGrams: 50, lengthMm: 40, widthMm: 30, heightMm: 20 })).status).toBe(201);
    const parent = await db.inventoryProduct.create({ data: { orgId: org, sku: "LUMINARIA", name: "Luminária", kind: "PARENT", currency: "BRL", categoryId: cat.luz.id } });
    expect((await edit(parent.id, { weightGrams: 300 })).status).toBe(400);
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "weightGrams" = 0 WHERE id = ${p.cabo.id}`).rejects.toThrow(/weightGrams_check/);
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "lengthMm" = NULL WHERE id = ${p.cabo.id}`).rejects.toThrow(/dimensions_check/);
    await expect(db.$executeRaw`INSERT INTO "ProductCategory" (id, "orgId", name, "normalizedName", "updatedAt") VALUES (${uuid()}, ${org}, ' x ', 'X', now())`).rejects.toThrow(/name_check/);
    // Variants inherit the parent's category in the ABC curve; one variant overrides it.
    p.var110 = await db.inventoryProduct.create({ data: { orgId: org, sku: "LUMINARIA-110", name: "Luminária 110V", kind: "VARIANT", parentId: parent.id, variant: "110V", currency: "BRL" } });
    p.var220 = await db.inventoryProduct.create({ data: { orgId: org, sku: "LUMINARIA-220", name: "Luminária 220V", kind: "VARIANT", parentId: parent.id, variant: "220V", currency: "BRL", categoryId: cat.eletrica.id } });
    p.semcat = await db.inventoryProduct.create({ data: { orgId: org, sku: "AVULSO", name: "Avulso", currency: "BRL" } });
  });

  it("imports and exports category, weight and dimensions; unknown or inactive categories reject the file", async () => {
    const header = "sku;nome;categoria;peso_g;comprimento_mm;largura_mm;altura_mm";
    const bad = await call("post", "products/import/preview").send({
      csv: `${header}\nNOVO1;Novo 1;Inexistente;;;;\nNOVO2;Novo 2;ferramentas manuais;;;;\nNOVO3;Novo 3;;10;5;;\nNOVO4;Novo 4;;1,5;;;`,
    }).expect(201);
    expect(bad.body.rows.map((r: any) => r.errors.join(" "))).toEqual([
      expect.stringContaining("não cadastrada"),
      expect.stringContaining("inativa"),
      expect.stringContaining("juntos"),
      expect.stringContaining("inteiros"),
    ]);
    const csv = `${header}\nNOVO1;Novo 1;material eletrico;120;100;80;60`;
    const preview = (await call("post", "products/import/preview").send({ csv }).expect(201)).body;
    expect(preview.summary).toMatchObject({ new: 1, errors: 0 });
    await call("post", "products/import").send({ csv, entryKey: "imp-" + uuid(), expectedCurrency: "BRL", previewHash: preview.previewHash }).expect(201);
    const created = await db.inventoryProduct.findUniqueOrThrow({ where: { orgId_sku: { orgId: org, sku: "NOVO1" } } });
    expect(created).toMatchObject({ categoryId: cat.eletrica.id, weightGrams: 120, lengthMm: 100, widthMm: 80, heightMm: 60 });
    // Same row again is UNCHANGED (category matched by normalized name).
    expect((await call("post", "products/import/preview").send({ csv }).expect(201)).body.summary).toMatchObject({ unchanged: 1, errors: 0 });
    const exported = (await call("get", "products/export").expect(200)).body.csv as string;
    const lines = exported.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toContain("endereco;categoria;marca;peso_g;comprimento_mm;largura_mm;altura_mm;descricao_curta;descricao;informacoes_complementares;seo_titulo;seo_descricao;ficha_tecnica;saldo_vendavel");
    expect(lines.find((l) => l.startsWith("CABO;"))).toContain(";Material Elétrico;;200;100;100;50;");
  });

  it("classifies categories with the ABC policy, separates uncategorized sales and reconciles with products", async () => {
    // Elétrica: cabo 3×10 + plugue 2×5 (1 returned) + variante 220V 1×20 + NOVO1 1×10 = 30 + 5 + 20 + 10 = 65
    // Iluminação (inherited): 110V 2×15 = 30; no category: avulso 1×5 = 5.
    await order([{ product: p.cabo, quantity: 3, price: 1000, cost: 400 }, { product: p.plugue, quantity: 2, price: 500, cost: 100, returned: 1 }]);
    await order([{ product: p.var220, quantity: 1, price: 2000, cost: 800 }, { product: p.var110, quantity: 2, price: 1500, cost: 600 }]);
    const novo = await db.inventoryProduct.findUniqueOrThrow({ where: { orgId_sku: { orgId: org, sku: "NOVO1" } } });
    await order([{ product: novo, quantity: 1, price: 1000, cost: 300 }, { product: p.semcat, quantity: 1, price: 500, cost: 100 }]);
    await order([{ product: p.cabo, quantity: 50, price: 1000, cost: 400 }], "OPEN"); // not shipped: excluded
    const r = (await call("get", "sales-orders/abc?month=2026-11&dimension=category").expect(200)).body;
    expect(r.dimension).toBe("category");
    expect(r.rows.map((x: any) => [x.name, x.categoryId, x.abcClass, x.revenueCents, x.orders])).toEqual([
      ["Material Elétrico", cat.eletrica.id, "A", 6500, 3],
      // Crosses the 80% boundary (68,4% → 100%), so it stays in A by the same policy as the product curve.
      ["Iluminação", cat.luz.id, "A", 3000, 1],
    ]);
    // With A at 60%, the same data yields A/B — same classifyAbc, configurable limits.
    const strict = (await call("get", "sales-orders/abc?month=2026-11&dimension=category&aPct=60&bPct=90").expect(200)).body;
    expect(strict.rows.map((x: any) => x.abcClass)).toEqual(["A", "B"]);
    expect(r.unidentified).toMatchObject({ name: UNCATEGORIZED_LABEL, revenueCents: 500, orders: 1 });
    expect(r.grandTotal).toBe(10000);
    expect(r.reconciliation.matches).toBe(true);
    expect(r.reconciliation.policy).toMatch(/categoria atual/);
    for (const metric of ["quantity", "margin"]) {
      expect((await call("get", `sales-orders/abc?month=2026-11&dimension=category&metric=${metric}`).expect(200)).body.reconciliation.matches).toBe(true);
    }
    const csv = (await call("get", "sales-orders/abc/export?month=2026-11&dimension=category").expect(200)).body;
    expect(csv.filename).toBe("curva-abc-categorias-2026-11-revenue.csv");
    const rows = csv.csv.replace(/^﻿/, "").split("\r\n");
    expect(rows[0]).toBe("posicao;classe;categoria;pedidos;quantidade_liquida;faturamento_liquido;margem;participacao_pct;acumulado_pct;faturamento_estimado_categoria_atual;margem_completa;faturamento_custo_desconhecido");
    // AVULSO was created with cost 0 and no cost record: unknown cost, so its margin is not counted as R$ 4,00.
    expect(rows).toContain(`;sem classe;${UNCATEGORIZED_LABEL};1;1;5,00;0,00;;;;nao;5,00`);
    await call("get", "sales-orders/abc?dimension=brand").expect(400);
    // A foreign organization never sees these categories.
    const foreignAbc = (await call("get", "sales-orders/abc?month=2026-11&dimension=category", "ADMIN", foreign).expect(200)).body;
    expect(foreignAbc.rows).toEqual([]);
    expect(foreignAbc.unidentified).toBeNull();
  });

  it("adds a package estimate to the picking queue from product data", async () => {
    const kit = await db.inventoryProduct.create({ data: { orgId: org, sku: "KIT-INSTALACAO", name: "Kit instalação", kind: "KIT", currency: "BRL" } });
    await db.inventoryKitComponent.createMany({
      data: [
        { orgId: org, kitId: kit.id, componentId: p.cabo.id, quantity: 2 },
        { orgId: org, kitId: kit.id, componentId: p.semcat.id, quantity: 1 },
      ],
    });
    const o = await order([{ product: p.plugue, quantity: 3, price: 500, cost: 100 }, { product: kit, quantity: 1, price: 3000, cost: 900 }], "OPEN");
    const queue = (await sales.pickingQueue(org)).items;
    const entry = queue.find((q: any) => q.id === o.id)!;
    expect(entry.packageEstimate).toEqual({
      units: 4,
      weightGrams: 3 * 50 + 2 * 200,
      volumeCm3: 3 * 24 + 2 * 500,
      maxSideMm: 100,
      complete: false,
      missingWeight: ["AVULSO"],
      missingDimensions: ["AVULSO"],
    });
    // Route stops keep their previous shape (no physical fields leak into it).
    expect(Object.keys(entry.pickingRoute[0]).sort()).not.toContain("weightGrams");
  });
});
