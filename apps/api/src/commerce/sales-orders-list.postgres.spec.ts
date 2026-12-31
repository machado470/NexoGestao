import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { SalesOrdersService } from "./sales-orders";
import { RestockService } from "./restock";
import { prismaQueryCounter } from "./prisma-query-counter";

// F2 · Lote 7 — situação da cobrança na lista de pedidos e fornecedor da reposição:
// consultas constantes por página (sem N+1), isolamento por empresa e mesma regra do detalhe.
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.SALES_LIST_TEST_DATABASE_URL === url ? describe : describe.skip)("Sales order list charge and restock supplier with isolated PostgreSQL", () => {
  let db: PrismaClient, orders: SalesOrdersService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  let count: ReturnType<typeof prismaQueryCounter>;
  let customer: any, foreignCustomer: any;
  const order = (orgId = org) =>
    db.salesOrder.create({ data: { orgId, entryKey: uuid(), currency: "BRL", subtotalCents: 1000, totalCents: 1000, actorUserId: actor, status: "FULFILLED", fulfilledAt: new Date() } });
  const charge = (salesOrderId: string, status: "PENDING" | "PAID" | "OVERDUE" | "CANCELED", orgId = org, customerId = customer.id, createdAt = new Date()) =>
    db.charge.create({ data: { orgId, customerId, salesOrderId, amountCents: 1000, currency: "BRL", status, dueDate: new Date("2026-12-30T12:00:00Z"), createdAt } });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } }, log: [{ emit: "event", level: "query" }] });
    count = prismaQueryCounter(db);
    await db.organization.createMany({
      data: [
        { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
        { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
      ],
    });
    customer = await db.customer.create({ data: { orgId: org, name: "Cliente", phone: "11900000101" } });
    foreignCustomer = await db.customer.create({ data: { orgId: foreign, name: "Outro", phone: "11900000102" } });
    orders = new SalesOrdersService(db as any, {} as any);
  });

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } };
    await db.auditEvent.deleteMany({ where });
    await db.charge.deleteMany({ where });
    await db.salesOrder.deleteMany({ where });
    await db.supplierProduct.deleteMany({ where });
    await db.supplier.deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("returns the latest non-canceled charge of each order, isolated by company", async () => {
    const paid = await order();
    await charge(paid.id, "CANCELED", org, customer.id, new Date("2026-12-01T10:00:00Z"));
    await charge(paid.id, "PAID", org, customer.id, new Date("2026-12-02T10:00:00Z"));
    const none = await order();
    const canceledOnly = await order();
    await charge(canceledOnly.id, "CANCELED");
    const other = await order(foreign);
    await charge(other.id, "OVERDUE", foreign, foreignCustomer.id);
    const list = await orders.list(org, 1);
    const byId = new Map(list.items.map((item: any) => [item.id, item]));
    expect((byId.get(paid.id) as any).charge).toMatchObject({ status: "PAID", amountCents: 1000 });
    expect((byId.get(none.id) as any).charge).toBeNull();
    expect((byId.get(canceledOnly.id) as any).charge).toBeNull();
    expect(byId.has(other.id)).toBe(false);
    const foreignList = await orders.list(foreign, 1);
    expect(foreignList.items).toHaveLength(1);
    expect((foreignList.items[0] as any).charge).toMatchObject({ status: "OVERDUE" });
  });

  it("keeps a constant number of queries per page (no N+1)", async () => {
    const few = (await count(() => orders.list(org, 1))).queries;
    for (let i = 0; i < 20; i += 1) { const o = await order(); await charge(o.id, i % 2 ? "PENDING" : "OVERDUE"); }
    const { result: page, queries } = await count(() => orders.list(org, 1));
    expect(page.items.length).toBeGreaterThan(20);
    expect(queries).toBe(few);
    expect(queries).toBeLessThanOrEqual(5);
  });

  it("identifies the restock supplier by id, only active suppliers of the same company", async () => {
    const product = await db.inventoryProduct.create({ data: { orgId: org, sku: "CABO-L7", name: "Cabo", currency: "BRL", onHand: 0, minQuantity: 5 } });
    const fast = await db.supplier.create({ data: { orgId: org, name: "Mesmo nome" } });
    const twin = await db.supplier.create({ data: { orgId: org, name: "Mesmo nome" } });
    const inactive = await db.supplier.create({ data: { orgId: org, name: "Inativo", active: false } });
    await db.supplierProduct.createMany({
      data: [
        { orgId: org, supplierId: fast.id, productId: product.id, leadTimeDays: 3 },
        { orgId: org, supplierId: twin.id, productId: product.id, leadTimeDays: 9 },
        { orgId: org, supplierId: inactive.id, productId: product.id, leadTimeDays: 1 },
      ],
    });
    const r = await new RestockService(db as any).suggestions(org, 30, 7);
    const row = r.items.find((item: any) => item.sku === "CABO-L7")!;
    // Dois fornecedores com o mesmo nome: o identificador desfaz a ambiguidade.
    expect(row).toMatchObject({ supplierName: "Mesmo nome", supplierId: fast.id, leadTimeDays: 3 });
    const foreignRows = await new RestockService(db as any).suggestions(foreign, 30, 7);
    expect(foreignRows.items.every((item: any) => item.supplierId === null)).toBe(true);
  });
});
