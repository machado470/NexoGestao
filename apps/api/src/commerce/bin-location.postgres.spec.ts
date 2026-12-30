import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { ProductCatalogController, ProductCatalogService, normalizeBinLocation } from "./product-catalog";
import { SalesOrdersController, SalesOrdersService, pickingRoute } from "./sales-orders";
import { PrismaService } from "../prisma/prisma.service";
import { FinanceService } from "../finance/finance.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("pick location helpers (ECOM-19)", () => {
  it("normalizes locations", () => {
    expect(normalizeBinLocation("  a-03   02 ")).toBe("A-03 02");
    expect(normalizeBinLocation("")).toBeNull();
    expect(normalizeBinLocation(undefined)).toBeNull();
  });
  it("orders stops naturally, expands kits, aggregates repeated products and puts unknown locations last", () => {
    const item = (productId: string, binLocation: string | null) => ({ productId, sku: productId.toUpperCase(), name: productId, barcode: null, binLocation });
    const route = pickingRoute([
      { ...item("cabo", "A-10"), pending: 2, kind: "SIMPLE", components: [] },
      {
        ...item("kit", null), pending: 3, kind: "KIT",
        components: [{ ...item("cabo", "A-10"), quantityPerKit: 2 }, { ...item("plugue", "A-2"), quantityPerKit: 1 }],
      },
      { ...item("fita", null), pending: 1, kind: "SIMPLE", components: [] },
      { ...item("luva", "B-1"), pending: 0, kind: "SIMPLE", components: [] },
    ]);
    expect(route.map((s) => [s.sku, s.binLocation, s.quantity])).toEqual([
      ["PLUGUE", "A-2", 3],
      ["CABO", "A-10", 8],
      ["FITA", null, 1],
    ]);
  });
});

const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.BIN_LOCATION_TEST_DATABASE_URL === url ? describe : describe.skip)("Pick locations with isolated PostgreSQL (ECOM-19)", () => {
  let app: any, db: PrismaClient;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const p: Record<string, any> = {};
  const api = (method: "get" | "post", path: string, role = "ADMIN", tenant = org) =>
    request(app.getHttpServer())[method]("/commerce/" + path).set("x-test-actor", actor).set("x-test-org", tenant).set("x-test-role", role);

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({
      data: [
        { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
        { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
      ],
    });
    p.cable = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO", name: "Cabo", currency: "BRL", onHand: 50, saleCents: 100 } });
    p.plug = await db.inventoryProduct.create({ data: { orgId: org, sku: "PLUGUE", name: "Plugue", currency: "BRL", onHand: 50, saleCents: 100 } });
    p.tape = await db.inventoryProduct.create({ data: { orgId: org, sku: "FITA", name: "Fita", currency: "BRL", onHand: 50, saleCents: 100 } });
    p.kit = await db.inventoryProduct.create({
      data: {
        orgId: org, sku: "KIT", name: "Kit", kind: "KIT", currency: "BRL", saleCents: 300,
        kitComponents: { create: [{ componentId: p.cable.id, quantity: 2 }, { componentId: p.plug.id, quantity: 1 }] },
      },
    });
    const module = await Test.createTestingModule({
      controllers: [ProductCatalogController, SalesOrdersController],
      providers: [ProductCatalogService, SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
    await db.productImport.deleteMany({ where });
    await db.productCostRevision.deleteMany({ where });
    await db.stockReservation.deleteMany({ where });
    await db.salesOrderLine.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.kitCompositionRevisionComponent.deleteMany({ where });
    await db.kitCompositionRevision.deleteMany({ where });
    await db.inventoryKitComponent.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("edits the location with normalization, audit and type rules", async () => {
    await api("post", `products/${p.cable.id}/edit`).send({ expectedVersion: 0, binLocation: " a-10 " }).expect(201);
    const cable = await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.cable.id } });
    expect(cable).toMatchObject({ binLocation: "A-10", version: 1 });
    const audit = await db.auditEvent.findFirstOrThrow({ where: { orgId: org, entityId: p.cable.id } });
    expect((audit.metadata as any).changes.binLocation).toEqual({ before: null, after: "A-10" });
    await api("post", `products/${p.plug.id}/edit`).send({ expectedVersion: 0, binLocation: "A-2" }).expect(201);
    await api("post", `products/${p.plug.id}/edit`).send({ expectedVersion: 1, binLocation: "##" }).expect(400);
    await api("post", `products/${p.plug.id}/edit`).send({ expectedVersion: 1, binLocation: "x".repeat(33) }).expect(400);
    await api("post", `products/${p.kit.id}/edit`).send({ expectedVersion: 0, binLocation: "K-1" }).expect(400);
    await api("post", `products/${p.cable.id}/edit`, "ADMIN", foreign).send({ expectedVersion: 1, binLocation: "Z-9" }).expect(404);
    // Clearing works.
    await api("post", `products/${p.tape.id}/edit`).send({ expectedVersion: 0, binLocation: "C-1" }).expect(201);
    await api("post", `products/${p.tape.id}/edit`).send({ expectedVersion: 1, binLocation: "" }).expect(201);
    expect((await db.inventoryProduct.findUniqueOrThrow({ where: { id: p.tape.id } })).binLocation).toBeNull();
    // Database guard independent of the service.
    await expect(db.inventoryProduct.update({ where: { id: p.plug.id }, data: { binLocation: "a-2" } })).rejects.toThrow();
    await expect(db.inventoryProduct.update({ where: { id: p.kit.id }, data: { binLocation: "K-1" } })).rejects.toThrow();
  });

  it("imports and exports the location column with validation", async () => {
    const csv = [
      "sku;nome;tipo;sku_pai;variacao;codigo_barras;estoque_minimo;custo;preco;endereco",
      "LUVA;Luva;pai;;;;;;;A-1",
      "BROCA;Broca;simples;;;;0;1,00;2,00;??",
      "PARAFUSO;Parafuso;simples;;;;0;0,10;0,50;b-07-03",
    ].join("\n");
    const preview = (await api("post", "products/import/preview").send({ csv }).expect(201)).body;
    expect(preview.rows.find((r: any) => r.sku === "LUVA").errors[0]).toContain("Produto pai não tem endereço");
    expect(preview.rows.find((r: any) => r.sku === "BROCA").errors[0]).toContain("Endereço inválido");
    expect(preview.rows.find((r: any) => r.sku === "PARAFUSO").status).toBe("NEW");
    const ok = "sku;nome;tipo;codigo_barras;estoque_minimo;custo;preco;endereco\nPARAFUSO;Parafuso;simples;;0;0,10;0,50;b-07-03";
    const reviewed = (await api("post", "products/import/preview").send({ csv: ok }).expect(201)).body;
    await api("post", "products/import").send({ csv: ok, entryKey: "imp-" + uuid(), expectedCurrency: "BRL", previewHash: reviewed.previewHash }).expect(201);
    expect((await db.inventoryProduct.findFirstOrThrow({ where: { orgId: org, sku: "PARAFUSO" } })).binLocation).toBe("B-07-03");
    const exported = (await api("get", "products/export").expect(200)).body.csv as string;
    expect(exported.split("\r\n")[0]).toContain(";preco;endereco;categoria;marca;peso_g;comprimento_mm;largura_mm;altura_mm;descricao_curta;descricao;informacoes_complementares;seo_titulo;seo_descricao;ficha_tecnica;saldo_vendavel");
    expect(exported).toContain("CABO;Cabo;simples;;;;0;0,00;1,00;A-10;");
  });

  it("returns a picking route ordered by location with kits expanded", async () => {
    const order = (await api("post", "sales-orders")
      .send({
        entryKey: "so-" + uuid(), expectedCurrency: "BRL",
        lines: [{ productId: p.kit.id, quantity: 2 }, { productId: p.cable.id, quantity: 1 }, { productId: p.tape.id, quantity: 3 }],
      })
      .expect(201)).body;
    const queue = (await api("get", "sales-orders/picking-queue?page=1").expect(200)).body.items;
    const entry = queue.find((o: any) => o.id === order.id);
    expect(entry.pickingRoute.map((s: any) => [s.sku, s.binLocation, s.quantity])).toEqual([
      ["PLUGUE", "A-2", 2],
      ["CABO", "A-10", 5],
      ["FITA", null, 3],
    ]);
    expect(entry.lines.find((l: any) => l.sku === "KIT").components.map((c: any) => [c.sku, c.binLocation, c.quantityPerKit])).toEqual([
      ["CABO", "A-10", 2],
      ["PLUGUE", "A-2", 1],
    ].sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)));
    expect((await api("get", "sales-orders/picking-queue?page=1", "ADMIN", foreign).expect(200)).body.items).toEqual([]);
  });
});
