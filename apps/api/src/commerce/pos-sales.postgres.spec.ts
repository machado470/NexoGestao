import { Test } from "@nestjs/testing";
import { UnauthorizedException, ValidationPipe } from "@nestjs/common";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { PosController, PosService } from "./pos";
import { PosRefundsController, PosRefundsService } from "./pos-refunds";
import { PosSalesController, PosSalesService, localDayStart } from "./pos-sales";
import { SalesOrdersService } from "./sales-orders";
import { CommerceService } from "./commerce.service";
import { FinanceService } from "../finance/finance.service";
import { PrismaService } from "../prisma/prisma.service";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";

describe("localDayStart", () => {
  it("is the local midnight, across daylight saving changes", () => {
    const now = new Date("2026-12-30T21:50:00Z");
    expect(localDayStart(now, "America/Sao_Paulo", 0).toISOString()).toBe("2026-12-30T03:00:00.000Z");
    expect(localDayStart(new Date("2026-12-31T02:30:00Z"), "America/Sao_Paulo", 0).toISOString()).toBe("2026-12-30T03:00:00.000Z"); // 23h30 ainda é dia 30
    expect(localDayStart(new Date("2027-01-01T12:00:00Z"), "America/Sao_Paulo", 1).toISOString()).toBe("2026-12-31T03:00:00.000Z");
    expect(localDayStart(new Date("2026-11-02T15:00:00Z"), "America/New_York", 1).toISOString()).toBe("2026-11-01T04:00:00.000Z"); // antes de o relógio voltar
  });
});

/** Comercial · Lote 7 — a lista e o detalhe das vendas do PDV: quem vê o quê, busca, períodos, totais e páginas. */
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.POS_SALES_TEST_DATABASE_URL === url ? describe : describe.skip)("POS sales list with isolated PostgreSQL (Lote 7)", () => {
  let app: any, db: PrismaClient;
  const org = uuid(), foreign = uuid(), ana = uuid(), bia = uuid(), manager = uuid();
  const s: Record<string, any> = {};
  const call = (method: "get" | "post", path: string, body?: object, who: string = manager, role = "MANAGER", tenant = org) => {
    const r = request(app.getHttpServer())[method]("/commerce/pos/" + path).set("x-test-actor", who).set("x-test-org", tenant).set("x-test-role", role);
    return body ? r.send(body) : r;
  };
  const list = async (query = "", who = manager, role = "MANAGER", tenant = org) => (await call("get", `sales${query}`, undefined, who, role, tenant).expect(200)).body;
  const open = async (who: string, role = "STAFF", tenant = org) =>
    (await call("post", "session", { entryKey: "open-" + uuid(), expectedCurrency: "BRL", openingCashCents: 0 }, who, role, tenant).expect(201)).body.session.id;
  const sell = async (who: string, product: any, quantity: number, method: string, customerId?: string, tenant = org) =>
    (await call("post", "sales", {
      entryKey: "sale-" + uuid(), expectedCurrency: "BRL", customerId, lines: [{ productId: product.id, quantity }], payments: [{ method, amountCents: product.saleCents * quantity }],
    }, who, who === manager ? "MANAGER" : "STAFF", tenant).expect(201)).body.order;
  /** As datas do caixa são sempre as do banco; aqui são movidas sem os gatilhos. */
  const move = (table: string, column: string, id: string, days: number) =>
    db.$executeRawUnsafe(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "${table}" SET "${column}" = "${column}" - interval '${days} days' WHERE id = '${id}'; END $$`);

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    await db.organization.createMany({ data: [org, foreign].map((id) => ({ id, name: id, slug: id, currency: "BRL", timezone: "America/Sao_Paulo" })) });
    const module = await Test.createTestingModule({
      controllers: [PosController, PosSalesController, PosRefundsController],
      providers: [PosService, PosSalesService, PosRefundsService, SalesOrdersService, { provide: PrismaService, useValue: db }, { provide: FinanceService, useValue: {} }],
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
    const commerce = new CommerceService(db as any);
    const product = async (sku: string, name: string, saleCents: number, tenant = org) => {
      const created = await commerce.createProduct(tenant, { sku, name, expectedCurrency: "BRL", minQuantity: 0, costCents: 1, saleCents } as any, manager);
      await db.inventoryProduct.update({ where: { id: created.id }, data: { onHand: 100 } });
      return created;
    };
    s.cabo = await product("CABO", "Cabo flexível", 1000);
    s.fita = await product("FITA_20%", "Fita isolante", 350);
    s.alheio = await product("CABO", "Cabo flexível", 1000, foreign);
    s.cliente = await db.customer.create({ data: { orgId: org, name: "Marina Prado", phone: "11900000071" } });
    await db.user.create({ data: { id: ana, orgId: org, email: `${ana}@exemplo.invalid`, role: "STAFF" } });
    await db.person.create({ data: { orgId: org, userId: ana, name: "Ana", role: "STAFF" } });
    s.ana = await open(ana);
    s.bia = await open(bia);
    await open(manager, "MANAGER", foreign);
    s.first = await sell(ana, s.cabo, 2, "PIX", s.cliente.id);
    for (let i = 0; i < 8; i += 1) await sell(ana, s.fita, 1, "CASH");
    s.biaSale = await sell(bia, s.cabo, 1, "CARD");
    s.alien = await sell(manager, s.alheio, 5, "PIX", undefined, foreign);
    // Uma devolução com o cartão a confirmar, e uma venda de ontem.
    await call("post", `sales/${s.biaSale.id}/return-refund`, { entryKey: "ret-" + uuid(), reason: "Defeito", expectedCents: 1000, lines: [{ orderLineId: s.biaSale.lines[0].id, quantity: 1, condition: "DAMAGED" }] }).expect(201);
    s.old = await sell(ana, s.cabo, 3, "PIX");
    await move("SalesOrder", "createdAt", s.old.id, 1);
  });

  afterAll(async () => {
    await app?.close();
    const where = { orgId: { in: [org, foreign] } };
    for (const model of [
      "auditEvent", "financialReceiptEntry", "posRefund", "posPayment", "stockMovement", "salesReturnLine", "salesReturn", "shipmentLine", "shipment", "stockReservation", "salesOrderLine", "salesOrder",
      "cashMovement", "cashRegisterSession", "productCostRevision", "productPriceRevision", "person", "user",
    ]) await (db as any)[model].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("shows operators only their own sales, without the method while the drawer is open", async () => {
    const team = await list();
    expect(team).toMatchObject({ currency: "BRL", total: 10, page: 1, pages: 2, totals: { all: { count: 10, cents: 2000 + 8 * 350 + 1000 }, returned: { count: 1, cents: 1000 }, pending: { count: 1, cents: 1000 } } });
    expect(team.operators.map((o: any) => o.name)).toEqual(["Ana", null]);
    expect(team.items[0]).toMatchObject({ id: s.biaSale.id, methods: ["CARD"], returned: true, pending: true, operatorName: null });
    const own = await list("", ana, "STAFF");
    expect(own).toMatchObject({ total: 9, operators: [], totals: { all: { cents: 4800 }, returned: { count: 0 }, pending: { count: 0 } } });
    expect(own.items.every((i: any) => i.methods === null && i.operatorName === "Ana")).toBe(true);
    // O operador não alcança o caixa de outra pessoa nem pelo filtro nem pelo endereço.
    expect((await list(`?operatorUserId=${bia}`, ana, "STAFF")).total).toBe(9);
    expect((await list(`?sessionId=${s.bia}`, ana, "STAFF")).total).toBe(0);
    await call("get", `sales/${s.biaSale.id}`, undefined, ana, "STAFF").expect(404);
    await call("get", "sales", undefined, uuid(), "VIEWER").expect(403);
    await call("get", `sales/${s.first.id}`, undefined, uuid(), "VIEWER").expect(403);
  });

  it("isolates companies in the list, the search and the detail", async () => {
    const other = await list("?period=all", manager, "MANAGER", foreign);
    expect(other).toMatchObject({ total: 1, items: [{ id: s.alien.id }] });
    expect((await list("?period=all&q=cabo")).items.map((i: any) => i.id)).not.toContain(s.alien.id);
    await call("get", `sales/${s.first.id}`, undefined, manager, "MANAGER", foreign).expect(404);
    expect((await list(`?sessionId=${s.ana}`, manager, "MANAGER", foreign)).total).toBe(0);
    expect((await list(`?operatorUserId=${ana}&period=all`, manager, "MANAGER", foreign)).total).toBe(0);
  });

  it("finds by receipt, customer and product, taking what is typed literally", async () => {
    const ids = async (q: string) => (await list(`?q=${encodeURIComponent(q)}`)).items.map((i: any) => i.id);
    const receipt = `PDV-${s.first.id.slice(0, 8).toUpperCase()}`;
    expect(await ids(receipt)).toEqual([s.first.id]);
    expect(await ids(receipt.toLowerCase())).toEqual([s.first.id]);
    expect(await ids("marina")).toEqual([s.first.id]);
    expect(await ids("FLEXÍVEL")).toEqual([s.biaSale.id, s.first.id]);
    expect((await list("?q=fita_20%25")).total).toBe(8);
    expect(await ids("%")).toHaveLength(8); // só o SKU que tem o próprio "%"
    expect(await ids("\\")).toEqual([]);
    expect(await ids("' OR 1=1 --")).toEqual([]);
  });

  it("follows the civil day of the company and the register, whatever the date", async () => {
    expect((await list("?period=yesterday")).items.map((i: any) => i.id)).toEqual([s.old.id]);
    for (const period of ["7", "30", "all"]) expect((await list(`?period=${period}`)).total).toBe(11);
    expect(await list(`?sessionId=${s.ana}`)).toMatchObject({ total: 10, totals: { all: { cents: 4800 + 3000 } } });
    expect((await list(`?operatorUserId=${ana}`)).total).toBe(9);
    for (const q of ["?period=60", "?situation=x", "?page=0", "?sessionId=1", "?extra=1", `?q=${"x".repeat(121)}`]) await call("get", `sales${q}`).expect(400);
  });

  it("filters by situation and pages without repeating or losing a sale", async () => {
    expect((await list("?situation=pending")).items.map((i: any) => i.id)).toEqual([s.biaSale.id]);
    expect((await list("?situation=returned")).total).toBe(1);
    const pages = [await list(), await list("?page=2")];
    expect(pages.map((p) => p.items.length)).toEqual([8, 2]);
    expect(new Set(pages.flatMap((p) => p.items.map((i: any) => i.id))).size).toBe(10);
    expect(pages[1].totals).toEqual(pages[0].totals);
    // Confirmado, deixa de esperar e continua devolvido.
    const refund = (await call("get", `sales/${s.biaSale.id}`).expect(200)).body.refunds[0];
    await call("post", `refunds/${refund.id}/confirm`, {}).expect(201);
    expect((await list()).totals).toMatchObject({ returned: { count: 1, cents: 1000 }, pending: { count: 0, cents: 0 } });
  });

  it("tells the whole story of a sale", async () => {
    expect((await call("get", `sales/${s.first.id}`, undefined, ana, "STAFF").expect(200)).body).toMatchObject({
      receiptNumber: `PDV-${s.first.id.slice(0, 8).toUpperCase()}`, customerName: "Marina Prado", operatorName: "Ana", totalCents: 2000, discountCents: 0,
      lines: [{ sku: "CABO", quantity: 2, returnedQuantity: 0, unitPriceCents: 1000 }], payments: [{ method: "PIX", amountCents: 2000 }], returns: [], refunds: [], unrefundedCents: 0,
    });
  });
});
