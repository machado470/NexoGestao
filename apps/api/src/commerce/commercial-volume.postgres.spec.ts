import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { SalesOrdersService } from "./sales-orders";
import { PurchasesService } from "./purchases";
import { RestockService } from "./restock";
import { prismaQueryCounter } from "../../test/prisma-query-counter";

// Comercial · Lote 1 — volume fictício pelo fluxo real (reserva, envio, cancelamento e recebimento): 150 produtos,
// 100 pedidos (65 aguardando envio), compras recebidas em parte e uma segunda empresa com os mesmos SKUs.
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.COMMERCIAL_VOLUME_TEST_DATABASE_URL === url ? describe : describe.skip)("Commercial lists and picking queue at volume with isolated PostgreSQL", () => {
  let db: PrismaClient, sales: SalesOrdersService, purchases: PurchasesService;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const open: any[] = [], canceled: any[] = [], fulfilled: any[] = [];
  let foreignOrder: any, kits: any[], simple: any[], variants: any[];
  let queries = 0;
  const count = async <T>(run: () => Promise<T>) => { queries = 0; const result = await run(); return { result, queries }; };
  const place = (orgId: string, lines: Array<[string, number]>, customerId?: string) =>
    sales.create(orgId, actor, { entryKey: "so-" + uuid(), expectedCurrency: "BRL", customerId, lines: lines.map(([productId, quantity]) => ({ productId, quantity })) } as any) as Promise<any>;
  const wholeQueue = async (q = "") => {
    const first = await sales.pickingQueue(org, 1, q);
    const rest = await Promise.all(Array.from({ length: first.pages - 1 }, (_, i) => sales.pickingQueue(org, i + 2, q)));
    return [first, ...rest].flatMap((page) => page.items);
  };

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } }, log: [{ emit: "event", level: "query" }] });
    (db as any).$on("query", () => { queries += 1; });
    await db.organization.createMany({
      data: [
        { id: org, name: "A", slug: org, currency: "BRL", timezone: "America/Sao_Paulo" },
        { id: foreign, name: "B", slug: foreign, currency: "BRL", timezone: "UTC" },
      ],
    });
    sales = new SalesOrdersService(db as any, {} as any);
    purchases = new PurchasesService(db as any);
    const product = (data: Record<string, unknown>) =>
      db.inventoryProduct.create({ data: { orgId: org, currency: "BRL", onHand: 500, saleCents: 1000, costCents: 400, ...data } as any });
    simple = [];
    for (let i = 1; i <= 100; i += 1) simple.push(await product({ sku: `PRD-${String(i).padStart(3, "0")}`, name: `Produto ${i}`, barcode: `789000000${String(i).padStart(4, "0")}` }));
    variants = [];
    for (let i = 1; i <= 10; i += 1) {
      const parent = await product({ sku: `PAI-${i}`, name: `Linha ${i}`, kind: "PARENT", onHand: 0 });
      for (const color of ["AZUL", "PRETO", "VERDE"]) variants.push(await product({ sku: `VAR-${i}-${color}`, name: `Linha ${i}`, kind: "VARIANT", parentId: parent.id, variant: color }));
    }
    kits = [];
    for (let i = 1; i <= 10; i += 1)
      kits.push(await product({
        sku: `KIT-${i}`, name: `Conjunto ${i}`, kind: "KIT", onHand: 0,
        kitComponents: { create: [{ componentId: simple[89 + i - 1].id, quantity: 2 }, { componentId: variants[i].id, quantity: 1 }] },
      }));
    const customer = await db.customer.create({ data: { orgId: org, name: "Ateliê Sol", phone: "11900000201" } });
    for (let i = 0; i < 100; i += 1) {
      const lines: Array<[string, number]> = [[simple[i % 60].id, 2], [variants[i % 30].id, 1]];
      if (i % 10 === 0) lines.push([kits[(i / 10) % 10].id, 1]);
      const order = await place(org, lines, i % 7 === 0 ? customer.id : undefined);
      if (i % 20 < 13) {
        if (i % 20 === 1) await sales.ship(org, actor, order.id, { entryKey: "shp-" + uuid(), lines: [{ orderLineId: order.lines.find((l: any) => l.quantity === 2).id, quantity: 1 }] } as any);
        open.push(order);
      } else if (i % 20 < 18) fulfilled.push(await sales.fulfill(org, actor, order.id));
      else { await sales.cancel(org, actor, order.id, { reason: "Teste de volume" } as any); canceled.push(order); }
    }
    const foreignProduct = await db.inventoryProduct.create({ data: { orgId: foreign, sku: "PRD-001", name: "Produto 1", currency: "BRL", onHand: 50, saleCents: 1000 } });
    foreignOrder = await place(foreign, [[foreignProduct.id, 3]]);

    const supplier = await db.supplier.create({ data: { orgId: org, name: "Distribuidora Fictícia" } });
    for (let i = 0; i < 12; i += 1) {
      const order: any = await purchases.create(org, actor, { entryKey: "po-" + uuid(), expectedCurrency: "BRL", supplierId: supplier.id, lines: [{ productId: simple[i].id, quantity: 10, unitCostCents: 400 }, { productId: simple[i + 20].id, quantity: 4, unitCostCents: 400 }] } as any);
      const line = (sku: string) => order.lines.find((l: any) => l.sku === sku).id;
      if (i < 5) await purchases.receive(org, actor, order.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: line(simple[i].sku), quantity: 3 }] } as any);
      else if (i < 8) await purchases.receive(org, actor, order.id, { entryKey: "rc-" + uuid(), lines: [{ lineId: line(simple[i].sku), quantity: 10 }, { lineId: line(simple[i + 20].sku), quantity: 4 }] } as any);
    }
  }, 180_000);

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } };
    for (const table of ["charge", "stockMovement", "productCostRevision", "purchaseReceiptLine", "purchaseReceipt", "purchaseOrderLine", "purchaseOrder", "supplierProduct", "supplier", "shipmentLine", "shipment", "stockReservation", "salesOrderLine", "salesOrder", "kitCompositionRevisionComponent", "kitCompositionRevision", "inventoryKitComponent"])
      await (db as any)[table].deleteMany({ where });
    await db.inventoryProduct.deleteMany({ where: { ...where, parentId: { not: null } } });
    await db.inventoryProduct.deleteMany({ where });
    await db.customer.deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("prepares the requested volume", async () => {
    expect(await db.inventoryProduct.count({ where: { orgId: org } })).toBe(150);
    expect([open.length, fulfilled.length, canceled.length]).toEqual([65, 25, 10]);
  });

  it("DIAGNOSTICO", async () => {
    const all: string[] = [];
    (db as any).$on("query", (e: any) => all.push(e.query));
    const exact = prismaQueryCounter(db);
    const table = (sql: string) => (/query_counter/.test(sql) ? "MARCADOR" : (/count\(|sum\(/i.test(sql) ? "agregado " : "") + (/FROM "public"\."(\w+)"/.exec(sql)?.[1] ?? sql.slice(0, 40)));
    const tally: Record<string, number> = {}, precise: Record<string, number> = {}, late: Record<string, number> = {}, shapes: Record<string, number> = {};
    const N = 400;
    let lateRuns = 0, afterMarker = 0;
    for (let i = 0; i < N; i += 1) {
      const a = await count(() => sales.pickingQueue(org, 2));
      const b = await count(() => sales.pickingQueue(org, 1));
      tally[`${a.queries}/${b.queries}`] = (tally[`${a.queries}/${b.queries}`] ?? 0) + 1;
    }
    for (const page of [1, 2]) for (let i = 0; i < N; i += 1) {
      await exact(async () => null);
      all.length = 0;
      await sales.pickingQueue(org, page);
      const onTime = all.length;
      await exact(async () => null);
      const mine = all.slice(0, all.findIndex((q) => /query_counter/.test(q)));
      if (mine.length > onTime) { lateRuns += 1; for (const q of mine.slice(onTime)) late[table(q)] = (late[table(q)] ?? 0) + 1; }
      const shape = `pagina ${page}: ${mine.length} = ${mine.map(table).sort().join(", ")}`;
      shapes[shape] = (shapes[shape] ?? 0) + 1;
      if (i % 40 === 0) { const n = all.length; await new Promise((r) => setTimeout(r, 100)); afterMarker += all.length - n; }
    }
    for (let i = 0; i < N; i += 1) {
      const a = await exact(() => sales.pickingQueue(org, 2));
      const b = await exact(() => sales.pickingQueue(org, 1));
      precise[`${a.queries}/${b.queries}`] = (precise[`${a.queries}/${b.queries}`] ?? 0) + 1;
    }
    console.log("DIAG " + JSON.stringify({ medicaoAtual: tally, medicaoCorrigida: precise, execucoesComAtraso: `${lateRuns} de ${2 * N}`, atrasados: late, depoisDoMarcador: afterMarker, consultasReais: shapes }, null, 1));
  }, 300_000);

  it("reaches every waiting order through bounded pages, oldest first and without repetition", async () => {
    const first = await sales.pickingQueue(org);
    expect(first.items).toHaveLength(50);
    expect(first).toMatchObject({ total: 65, page: 1, pages: 2, summary: { orders: 65, partiallyShipped: 5 } });
    expect((await wholeQueue()).map((order) => order.id)).toEqual(open.map((order) => order.id));
    // The summary covers the whole queue and equals the reserved units of the order lines.
    const pending = (await wholeQueue()).flatMap((order) => order.lines).reduce((sum, line) => sum + line.pending, 0);
    expect(first.summary.pendingUnits).toBe(pending);
    expect((await sales.pickingQueue(org, 9)).items).toEqual([]);
    await expect(sales.pickingQueue(org, 0)).rejects.toThrow("Página inválida");
    await expect(sales.pickingQueue(org, 1, "x".repeat(121))).rejects.toThrow("Busca inválida");
  });

  it("keeps the number of queries constant for any page and search", async () => {
    const small = await count(() => sales.pickingQueue(org, 2));
    const large = await count(() => sales.pickingQueue(org, 1));
    expect(large.result.items.length).toBeGreaterThan(small.result.items.length);
    expect(large.queries).toBe(small.queries);
    const list = await count(() => sales.list(org, 1));
    expect(list.queries).toBeLessThanOrEqual(5);
    console.log(`consultas SQL: fila=${large.queries} lista de pedidos=${list.queries} lista de compras=${(await count(() => purchases.list(org, 1))).queries}`);
  });

  it("searches the whole queue by customer, SKU, barcode and by the components of a kit", async () => {
    const last = open[open.length - 1];
    const sku = last.lines.find((line: any) => line.sku.startsWith("PRD-")).sku;
    const expected = open.filter((order) => order.lines.some((line: any) => line.sku === sku)).map((order) => order.id);
    expect((await wholeQueue(sku.toLowerCase())).map((order) => order.id)).toEqual(expected);
    const barcode = simple.find((item) => item.sku === sku).barcode;
    expect((await wholeQueue(barcode)).map((order) => order.id)).toEqual(expected);
    expect(await wholeQueue("ateliê")).toHaveLength(open.filter((order) => order.customerId).length);
    // simple[89] is sold only inside KIT-1.
    const component = await wholeQueue(simple[89].sku);
    expect(component.length).toBeGreaterThan(0);
    expect(component.every((order) => order.lines.some((line: any) => line.sku === "KIT-1"))).toBe(true);
    const none = await sales.pickingQueue(org, 1, "inexistente");
    expect(none).toMatchObject({ items: [], total: 0, pages: 1, summary: { orders: 65 } });
  });

  it("opens an order outside the first page and never calls it shipped or canceled when it is not", async () => {
    const last = open[open.length - 1];
    expect((await sales.pickingQueue(org)).items.some((order) => order.id === last.id)).toBe(false);
    const found = await sales.pickingOrder(org, last.id);
    expect(found).toMatchObject({ id: last.id, status: "OPEN" });
    expect(found.order!.lines.every((line) => line.pending === line.quantity)).toBe(true);
    // Same shape as the queue entry of the same order.
    expect(found.order).toEqual((await sales.pickingQueue(org, 2)).items.find((order) => order.id === last.id));
    expect(await sales.pickingOrder(org, fulfilled[0].id)).toEqual({ id: fulfilled[0].id, status: "FULFILLED", order: null });
    expect(await sales.pickingOrder(org, canceled[0].id)).toEqual({ id: canceled[0].id, status: "CANCELED", order: null });
    await expect(sales.pickingOrder(org, uuid())).rejects.toThrow("Pedido não encontrado nesta empresa.");
  });

  it("isolates the two companies in the queue, the lookup, the totals and the search", async () => {
    await expect(sales.pickingOrder(org, foreignOrder.id)).rejects.toThrow("Pedido não encontrado nesta empresa.");
    await expect(sales.pickingOrder(foreign, open[0].id)).rejects.toThrow("Pedido não encontrado nesta empresa.");
    expect(await sales.pickingQueue(foreign, 1, "PRD-001")).toMatchObject({ total: 1, summary: { orders: 1, partiallyShipped: 0, pendingUnits: 3 } });
    expect((await wholeQueue("PRD-001")).some((order) => order.id === foreignOrder.id)).toBe(false);
    expect((await sales.list(foreign, 1)).totals).toEqual({ OPEN: 1, FULFILLED: 0, CANCELED: 0 });
    expect((await purchases.list(foreign, 1)).totals).toEqual({ OPEN: 0, PARTIALLY_RECEIVED: 0, RECEIVED: 0, CANCELED: 0 });
  });

  it("returns whole-company totals with any filter and the pending units of each order", async () => {
    for (const status of [undefined, "OPEN", "FULFILLED", "CANCELED"] as const) {
      const page = await sales.list(org, 1, status);
      expect(page.totals).toEqual({ OPEN: 65, FULFILLED: 25, CANCELED: 10 });
      expect(page.total).toBe(status ? page.totals[status] : 100);
      expect(page.items.length).toBeLessThanOrEqual(30);
      for (const item of page.items) expect(item.status === "OPEN" ? item.pendingUnits > 0 : item.pendingUnits === 0 && !item.partiallyShipped).toBe(true);
    }
    const rows = [...(await sales.list(org, 1, "OPEN")).items, ...(await sales.list(org, 2, "OPEN")).items, ...(await sales.list(org, 3, "OPEN")).items];
    expect(rows).toHaveLength(65);
    expect(rows.filter((row) => row.partiallyShipped)).toHaveLength(5);
    expect(rows.reduce((sum, row) => sum + row.pendingUnits, 0)).toBe((await sales.pickingQueue(org)).summary.pendingUnits);
    const partial = await purchases.list(org, 1, "PARTIALLY_RECEIVED");
    expect(partial).toMatchObject({ total: 5, totals: { OPEN: 4, PARTIALLY_RECEIVED: 5, RECEIVED: 3, CANCELED: 0 } });
    expect(partial.items.every((item) => item.unitsReceived === 3 && item.unitsOrdered === 14)).toBe(true);
    const restock = await new RestockService(db as any).suggestions(org, 30, 7);
    expect(restock.items.find((item: any) => item.sku === "PRD-099")!.costCents).toBe(400);
  });

  it("searches the portfolio and counts each status inside the search (Comercial · Lote 2)", async () => {
    const every = [...open, ...fulfilled, ...canceled];
    const sku = simple[13].sku;
    const expected = every.filter((order) => order.lines.some((line: any) => line.sku === sku)).map((order) => order.id).sort();
    for (const q of [sku.toLowerCase(), simple[13].barcode]) {
      const found = await sales.list(org, 1, undefined, q);
      expect(found.items.map((item) => item.id).sort()).toEqual(expected);
      expect(found.total).toBe(found.totals.OPEN + found.totals.FULFILLED + found.totals.CANCELED);
    }
    const customer = await sales.list(org, 1, "OPEN", "ateliê");
    expect(customer.total).toBe(open.filter((order) => order.customerId).length);
    // Choosing a status never changes the counts of the others.
    expect(customer.totals).toEqual((await sales.list(org, 1, undefined, "ateliê")).totals);
    expect(await sales.list(org, 1, undefined, "inexistente")).toMatchObject({ items: [], total: 0, pages: 1, totals: { OPEN: 0, FULFILLED: 0, CANCELED: 0 } });
    // The second company sells the same SKU and never sees these orders.
    expect((await sales.list(foreign, 1, undefined, "PRD-001")).items.map((item) => item.id)).toEqual([foreignOrder.id]);
    await expect(sales.list(org, 1, undefined, "x".repeat(121))).rejects.toThrow("Busca inválida");
    expect((await count(() => sales.list(org, 1, undefined, "ateliê"))).queries).toBeLessThanOrEqual(5);
  });

  it("finds an order by the identifier shown on the list, on the charge note and on the counter receipt", async () => {
    const target = open[20];
    const code = target.id.slice(0, 8);
    const expected = [...open, ...fulfilled, ...canceled].filter((order) => order.id.startsWith(code)).map((order) => order.id).sort();
    for (const q of [code, code.toUpperCase(), `#${code.toUpperCase()}`, ` PDV-${code.toUpperCase()} `, target.id]) {
      const found = await sales.list(org, 1, undefined, q);
      expect(found.items.map((item) => item.id).sort()).toEqual(q === target.id ? [target.id] : expected);
      expect(found.total).toBe(found.items.length);
    }
    // The identifier of another company finds nothing, and the search never matches the middle of an identifier.
    expect((await sales.list(foreign, 1, undefined, `#${code}`)).total).toBe(0);
    expect((await sales.list(org, 1, undefined, target.id.slice(9))).total).toBe(0);
  });

  it("filters by the charge shown on each order", async () => {
    expect(await sales.list(org, 1, undefined, "", "NONE")).toMatchObject({ total: 25, totals: { OPEN: 0, FULFILLED: 25, CANCELED: 0 } });
    const customer = await db.customer.findFirstOrThrow({ where: { orgId: org } });
    const charge = (index: number, status: "OVERDUE" | "PAID" | "CANCELED") =>
      db.charge.create({ data: { orgId: org, customerId: customer.id, salesOrderId: fulfilled[index].id, amountCents: 1000, currency: "BRL", status, dueDate: new Date("2026-12-10T12:00:00Z") } });
    await charge(0, "OVERDUE");
    await charge(1, "PAID");
    await charge(2, "CANCELED");
    expect((await sales.list(org, 1, undefined, "", "OVERDUE")).items.map((item) => item.id)).toEqual([fulfilled[0].id]);
    expect((await sales.list(org, 1, undefined, "", "PAID")).items.map((item) => item.id)).toEqual([fulfilled[1].id]);
    // A canceled charge leaves the order without a charge.
    const none = await sales.list(org, 1, undefined, "", "NONE");
    expect(none.total).toBe(23);
    expect(none.items.every((item) => item.charge === null && item.status === "FULFILLED")).toBe(true);
    expect((await sales.list(foreign, 1, undefined, "", "OVERDUE")).total).toBe(0);
    // An order still waiting to ship can already have a charge: the filter returns it with the charge to be shown.
    await db.charge.create({ data: { orgId: org, customerId: customer.id, salesOrderId: open[0].id, amountCents: 1000, currency: "BRL", status: "PENDING", dueDate: new Date("2027-01-10T12:00:00Z") } });
    const pending = await sales.list(org, 1, undefined, "", "PENDING");
    expect(pending).toMatchObject({ total: 1, totals: { OPEN: 1, FULFILLED: 0, CANCELED: 0 } });
    expect(pending.items[0]).toMatchObject({ id: open[0].id, status: "OPEN", charge: { status: "PENDING" } });
    expect(pending.items[0].pendingUnits).toBeGreaterThan(0);
    await expect(sales.list(org, 1, undefined, "", "CANCELED")).rejects.toThrow("Situação da cobrança inválida");
  });

  it("ships an order from beyond the first page and takes it out of the queue without touching the others", async () => {
    const last = open[open.length - 1];
    const line = last.lines.find((item: any) => item.quantity === 2);
    const before = (await sales.pickingQueue(org)).summary;
    const body = { entryKey: "shp-" + uuid(), lines: [{ orderLineId: line.id, quantity: 1 }] } as any;
    await sales.ship(org, actor, last.id, body);
    await sales.ship(org, actor, last.id, body);
    const partial = await sales.pickingOrder(org, last.id);
    expect(partial.order).toMatchObject({ partiallyShipped: true });
    expect((await sales.pickingQueue(org)).summary).toEqual({ orders: before.orders, partiallyShipped: before.partiallyShipped + 1, pendingUnits: before.pendingUnits - 1 });
    await sales.fulfill(org, actor, last.id);
    expect(await sales.pickingOrder(org, last.id)).toEqual({ id: last.id, status: "FULFILLED", order: null });
    expect((await wholeQueue()).map((order) => order.id)).toEqual(open.slice(0, -1).map((order) => order.id));
  });
});
