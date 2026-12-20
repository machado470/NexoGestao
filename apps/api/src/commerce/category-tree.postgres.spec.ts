import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { ProductBrandsController, ProductBrandsService, ProductCategoriesController, ProductCategoriesService } from "./product-categories";
import { CommerceService } from "./commerce.service";
import { SalesOrdersService } from "./sales-orders";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.CATEGORY_TREE_TEST_DATABASE_URL === url ? describe : describe.skip)("Category hierarchy with isolated PostgreSQL (ECOM-01)", () => {
  let app: any, db: PrismaClient, commerce: CommerceService, sales: SalesOrdersService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const c: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, body?: object, role = "ADMIN", tenant = org) => {
    const r = request(app.getHttpServer())[method]("/commerce/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
    return body ? r.send(body) : r;
  };
  const create = (name: string, parentId?: string, tenant = org) => call("post", "product-categories", { name, ...(parentId ? { parentId } : {}) }, "ADMIN", tenant);
  const version = async (id: string) => (await db.productCategory.findUniqueOrThrow({ where: { id } })).version;
  const move = async (id: string, parentId: string, status?: number) => {
    const r = call("post", `product-categories/${id}/edit`, { expectedVersion: await version(id), parentId });
    return status ? r.expect(status) : r;
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    commerce = new CommerceService(db as any);
    sales = new SalesOrdersService(db as any, {} as any);
    const module = await Test.createTestingModule({
      controllers: [ProductCategoriesController, ProductBrandsController],
      providers: [ProductCategoriesService, ProductBrandsService, { provide: PrismaService, useValue: db }],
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
    for (const model of ["auditEvent", "salesOrderLine", "salesOrder", "productCostRevision", "productPriceRevision"]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, kind: "VARIANT" } });
    await db.inventoryProduct.deleteMany({ where });
    await db.productCategory.updateMany({ where, data: { parentId: null } });
    await db.productCategory.deleteMany({ where });
    await db.productBrand.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("creates main categories and subcategories idempotently, with the full path, and keeps existing ids", async () => {
    c.legacy = await db.productCategory.create({ data: { orgId: org, name: "Ferramentas", normalizedName: "FERRAMENTAS" } }); // flat category from before
    c.eletrica = (await create("Elétrica").expect(201)).body;
    c.cabos = (await create("Cabos", c.eletrica.id).expect(201)).body;
    expect(c.cabos.parentId).toBe(c.eletrica.id);
    expect((await create("cabos", c.eletrica.id).expect(409)).body.message).toContain("Já existe");
    expect((await create("Cabos", c.eletrica.id).expect(201)).body.id).toBe(c.cabos.id); // replay
    expect((await create("Cabos").expect(409)).body.message).toMatch(/outro ponto da hierarquia/);
    c.flex = (await create("Flexíveis", c.cabos.id).expect(201)).body;
    const list = (await call("get", "product-categories").expect(200)).body;
    expect(list.map((x: any) => [x.path, x.depth])).toEqual([["Elétrica", 1], ["Elétrica › Cabos", 2], ["Elétrica › Cabos › Flexíveis", 3], ["Ferramentas", 1]]);
    expect(list.find((x: any) => x.name === "Ferramentas").id).toBe(c.legacy.id);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: c.cabos.id, action: "PRODUCT_CATEGORY_CREATED" } });
    expect(audit.metadata).toMatchObject({ name: "Cabos", parentId: c.eletrica.id });
  });

  it("refuses self-reference, cycles and excessive depth, in the API and in the database", async () => {
    expect((await move(c.eletrica.id, c.eletrica.id, 409)).body.message).toMatch(/pai de si mesma|abaixo dela mesma/);
    expect((await move(c.eletrica.id, c.flex.id, 409)).body.message).toMatch(/abaixo dela mesma ou de uma subcategoria/);
    await expect(db.$executeRaw`UPDATE "ProductCategory" SET "parentId" = ${c.flex.id} WHERE id = ${c.eletrica.id}`).rejects.toThrow(/abaixo dela mesma/);
    const l4 = (await create("Nível 4", c.flex.id).expect(201)).body;
    const l5 = (await create("Nível 5", l4.id).expect(201)).body;
    expect((await create("Nível 6", l5.id).expect(409)).body.message).toMatch(/5 níveis/);
    // Moving a subtree that would push its descendants below level 5.
    const outra = (await create("Outra raiz").expect(201)).body;
    const outraFilha = (await create("Outra filha", outra.id).expect(201)).body;
    await create("Outra neta", outraFilha.id).expect(201);
    expect((await move(outra.id, c.flex.id, 409)).body.message).toMatch(/5 níveis/);
    // Reorganization within limits works and is audited with before/after.
    expect((await move(outraFilha.id, c.eletrica.id, 201)).body.parentId).toBe(c.eletrica.id);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: outraFilha.id, action: "PRODUCT_CATEGORY_UPDATED" } });
    expect((audit.metadata as any).changes.parentId).toEqual({ before: outra.id, after: c.eletrica.id });
    expect((await move(outraFilha.id, "", 201)).body.parentId).toBeNull(); // back to the top level
  });

  it("never forms a cycle under concurrent moves", async () => {
    for (let round = 0; round < 3; round++) {
      const x = (await create(`X${round}`).expect(201)).body;
      const y = (await create(`Y${round}`).expect(201)).body;
      const results = await Promise.all([move(x.id, y.id), move(y.id, x.id)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const [rx, ry] = await Promise.all([db.productCategory.findUniqueOrThrow({ where: { id: x.id } }), db.productCategory.findUniqueOrThrow({ where: { id: y.id } })]);
      expect(rx.parentId === y.id && ry.parentId === x.id).toBe(false);
    }
  });

  it("defines inactivation with descendants and keeps categories with history", async () => {
    expect((await call("post", `product-categories/${c.cabos.id}/edit`, { expectedVersion: await version(c.cabos.id), active: false }).expect(409)).body.message).toMatch(/subcategorias ativas/);
    await call("post", `product-categories/${c.flex.id}/edit`, { expectedVersion: await version(c.flex.id), active: false }).expect(409); // has active "Nível 4"
    const l4 = await db.productCategory.findFirstOrThrow({ where: { orgId: org, name: "Nível 4" } });
    const l5 = await db.productCategory.findFirstOrThrow({ where: { orgId: org, name: "Nível 5" } });
    for (const id of [l5.id, l4.id, c.flex.id]) await call("post", `product-categories/${id}/edit`, { expectedVersion: await version(id), active: false }).expect(201);
    expect((await call("post", `product-categories/${l4.id}/edit`, { expectedVersion: await version(l4.id), active: true }).expect(409)).body.message).toMatch(/principal está inativa/);
    expect((await create("Sob inativa", c.flex.id).expect(409)).body.message).toMatch(/principal está inativa/);
    // No deletion endpoint exists; the rows (and their history) stay.
    expect(await db.productCategory.count({ where: { orgId: org, id: { in: [l4.id, l5.id, c.flex.id] } } })).toBe(3);
  });

  it("filters the catalog by a category and its subcategories, including variants that inherit", async () => {
    const parent = await db.inventoryProduct.create({ data: { orgId: org, sku: "LUMI", name: "Luminária", kind: "PARENT", currency: "BRL", categoryId: c.cabos.id } });
    await db.inventoryProduct.create({ data: { orgId: org, sku: "LUMI-110", name: "Luminária 110", kind: "VARIANT", parentId: parent.id, variant: "110", currency: "BRL" } });
    await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO-FLEX", name: "Cabo flex", currency: "BRL", categoryId: c.flex.id } });
    await db.inventoryProduct.create({ data: { orgId: org, sku: "MARTELO", name: "Martelo", currency: "BRL", categoryId: c.legacy.id } });
    const skus = async (categoryId: string) => (await commerce.products(org, 1, "", categoryId)).items.map((i: any) => i.sku).sort();
    expect(await skus(c.eletrica.id)).toEqual(["CABO-FLEX", "LUMI", "LUMI-110"]);
    expect(await skus(c.flex.id)).toEqual(["CABO-FLEX"]);
    expect(await skus(c.legacy.id)).toEqual(["MARTELO"]);
    await expect(commerce.products(org, 1, "", "x")).rejects.toThrow(/inválida/);
  });

  it("keeps the ABC per recorded category without adding children into their parents", async () => {
    const flex = await db.inventoryProduct.findFirstOrThrow({ where: { orgId: org, sku: "CABO-FLEX" } });
    const order = await db.salesOrder.create({ data: { orgId: org, entryKey: uuid(), currency: "BRL", subtotalCents: 1000, totalCents: 1000, actorUserId: actor, status: "FULFILLED", fulfilledAt: new Date() } });
    await db.salesOrderLine.create({ data: { orgId: org, salesOrderId: order.id, productId: flex.id, sku: "CABO-FLEX", name: "Cabo flex", quantity: 1, unitPriceCents: 1000, unitCostCents: 0, totalCents: 1000, shippedQuantity: 1 } });
    const r = await sales.abc(org, { month: new Date().toISOString().slice(0, 7), dimension: "category" } as any);
    expect(r.rows.map((x) => [x.name, x.revenueCents])).toEqual([["Flexíveis", 1000]]); // parent "Cabos"/"Elétrica" not summed
    expect(r.grandTotal).toBe(1000);
  });

  it("isolates organizations and keeps brands flat", async () => {
    await create("Invasora", c.eletrica.id, foreign).expect(404);
    const theirs = (await create("Delas", undefined, foreign).expect(201)).body;
    await move(c.cabos.id, theirs.id, 404);
    await expect(db.$executeRaw`UPDATE "ProductCategory" SET "parentId" = ${theirs.id} WHERE id = ${c.cabos.id}`).rejects.toThrow(/foreign key/);
    await call("post", "product-brands", { name: "Marca", parentId: c.eletrica.id }).expect(400);
    for (const role of ["MANAGER", "STAFF"]) await call("post", "product-categories", { name: "Nova", parentId: c.eletrica.id }, role).expect(403);
  });
});
