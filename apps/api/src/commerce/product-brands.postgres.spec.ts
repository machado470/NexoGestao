import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { ProductBrandsController, ProductBrandsService } from "./product-categories";
import { ProductCatalogController, ProductCatalogService } from "./product-catalog";
import { CommerceService } from "./commerce.service";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.PRODUCT_BRANDS_TEST_DATABASE_URL === url ? describe : describe.skip)("Product brands with isolated PostgreSQL (ECOM-01)", () => {
  let app: any, db: PrismaClient, commerce: CommerceService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const brand: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer())[method]("/commerce/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);
  const edit = async (id: string, body: Record<string, unknown>, tenant = org) => {
    const current = await db.inventoryProduct.findUniqueOrThrow({ where: { id } });
    return call("post", `products/${id}/edit`, "ADMIN", tenant).send({ expectedVersion: current.version, ...body });
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "UTC" })) });
    commerce = new CommerceService(db as any);
    const module = await Test.createTestingModule({
      controllers: [ProductBrandsController, ProductCatalogController],
      providers: [ProductBrandsService, ProductCatalogService, { provide: PrismaService, useValue: db }],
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
    await db.productImport.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.productBrand.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("follows the category rules: idempotent, accent-insensitive, versioned, audited and never deleted", async () => {
    const racing = await Promise.all([1, 2, 3].map(() => call("post", "product-brands").send({ name: "  Elétron   Fictício " })));
    expect(racing.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(racing.map((r) => r.body.id)).size).toBe(1);
    brand.eletron = racing[0].body;
    expect(brand.eletron).toMatchObject({ name: "Elétron Fictício", normalizedName: "ELETRON FICTICIO", version: 0 });
    expect((await call("post", "product-brands").send({ name: "eletron ficticio" }).expect(409)).body.message).toContain('Já existe a marca "Elétron Fictício"');
    brand.outra = (await call("post", "product-brands").send({ name: "Marca Demo" }).expect(201)).body;
    await call("post", `product-brands/${brand.outra.id}/edit`).send({ expectedVersion: 0, name: "Marca Demo Ltda" }).expect(201);
    await call("post", `product-brands/${brand.outra.id}/edit`).send({ expectedVersion: 0, active: false }).expect(409);
    await call("post", `product-brands/${brand.outra.id}/edit`).send({ expectedVersion: 1, name: "ELETRON ficticio" }).expect(409);
    await call("post", `product-brands/${brand.outra.id}/edit`).send({ expectedVersion: 1, active: false }).expect(201);
    expect((await call("post", "product-brands").send({ name: "marca demo ltda" }).expect(409)).body.message).toMatch(/inativa/);
    await call("post", "product-brands").send({ name: "@marca" }).expect(400);
    const audit = await db.auditEvent.findMany({ where: { orgId: org, entityType: "ProductBrand" } });
    expect(audit.map((a) => a.action).sort()).toEqual(["PRODUCT_BRAND_CREATED", "PRODUCT_BRAND_CREATED", "PRODUCT_BRAND_UPDATED", "PRODUCT_BRAND_UPDATED"]);
    expect((await call("get", "product-brands").expect(200)).body.map((b: any) => [b.name, b.active])).toEqual([["Elétron Fictício", true], ["Marca Demo Ltda", false]]);
  });

  it("is ADMIN-only and isolated, including the composite foreign key", async () => {
    for (const role of ["MANAGER", "STAFF", "VIEWER"]) {
      await call("get", "product-brands", role).expect(403);
      await call("post", "product-brands", role).send({ name: "Nova" }).expect(403);
    }
    expect((await call("get", "product-brands", "ADMIN", foreign).expect(200)).body).toEqual([]);
    await call("post", `product-brands/${brand.eletron.id}/edit`, "ADMIN", foreign).send({ expectedVersion: 0, name: "Roubada" }).expect(404);
    const foreignBrand = (await call("post", "product-brands", "ADMIN", foreign).send({ name: "Elétron Fictício" }).expect(201)).body;
    const mine = await db.inventoryProduct.create({ data: { orgId: org, sku: "ISOLADO", name: "Isolado", currency: "BRL" } });
    expect((await edit(mine.id, { brandId: foreignBrand.id })).status).toBe(404);
    await expect(db.$executeRaw`UPDATE "InventoryProduct" SET "brandId" = ${foreignBrand.id} WHERE id = ${mine.id}`).rejects.toThrow(/foreign key/);
    await expect(db.$executeRaw`INSERT INTO "ProductBrand" (id, "orgId", name, "normalizedName", "updatedAt") VALUES (${uuid()}, ${org}, 'x', 'X', now())`).rejects.toThrow(/name_check/);
    await db.inventoryProduct.delete({ where: { id: mine.id } });
  });

  it("assigns brands on creation, edit (audited) and CSV, refusing inactive or unknown brands", async () => {
    const created = await commerce.createProduct(org, {
      sku: "FONTE", name: "Fonte", expectedCurrency: "BRL", minQuantity: 0, costCents: 100, saleCents: 200, brandId: brand.eletron.id,
    } as any, actor);
    expect(created.brandId).toBe(brand.eletron.id);
    await expect(commerce.createProduct(org, {
      sku: "OUTRA", name: "Outra", expectedCurrency: "BRL", minQuantity: 0, costCents: 0, saleCents: 0, brandId: brand.outra.id,
    } as any, actor)).rejects.toThrow(/inativa/);
    const plain = await db.inventoryProduct.create({ data: { orgId: org, sku: "RELE", name: "Relé", currency: "BRL" } });
    expect((await edit(plain.id, { brandId: brand.eletron.id })).body).toMatchObject({ brandId: brand.eletron.id, version: 1 });
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: plain.id, action: "INVENTORY_PRODUCT_UPDATED" } });
    expect((audit.metadata as any).changes.brandId).toEqual({ before: null, after: brand.eletron.id });
    expect((await edit(plain.id, { brandId: brand.outra.id })).status).toBe(409);
    expect((await edit(plain.id, { brandId: "" })).body.brandId).toBeNull();
    const bad = await call("post", "products/import/preview").send({ csv: "sku;nome;marca\nN1;Novo 1;Inexistente\nN2;Novo 2;marca demo ltda" }).expect(201);
    expect(bad.body.rows.map((r: any) => r.errors.join(" "))).toEqual([expect.stringContaining("não cadastrada"), expect.stringContaining("inativa")]);
    const csv = "sku;nome;marca\nN1;Novo 1;eletron ficticio";
    const preview = (await call("post", "products/import/preview").send({ csv }).expect(201)).body;
    await call("post", "products/import").send({ csv, entryKey: "imp-" + uuid(), expectedCurrency: "BRL", previewHash: preview.previewHash }).expect(201);
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { orgId_sku: { orgId: org, sku: "N1" } } })).brandId).toBe(brand.eletron.id);
    const exported = (await call("get", "products/export").expect(200)).body.csv as string;
    expect(exported.split("\r\n").find((l) => l.startsWith("FONTE;"))).toContain(";Elétron Fictício;");
  });
});
