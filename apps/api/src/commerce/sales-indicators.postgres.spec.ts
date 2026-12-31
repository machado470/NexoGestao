import { PrismaClient } from "@prisma/client";
import { randomUUID as uuid } from "crypto";
import { prismaQueryCounter } from "./prisma-query-counter";
import { INDICATORS, SalesIndicatorsService, type Indicator, inOrder } from "./sales-indicators";

// Comercial · Lote 6 — regras aprovadas na seção 24.3 do Plano Mestre, com o mês civil da empresa em São Paulo.
const url = "postgresql://nexo@127.0.0.1:55439/postgres";
(process.env.SALES_INDICATORS_TEST_DATABASE_URL === url ? describe : describe.skip)("Sales indicators with isolated PostgreSQL", () => {
  let db: PrismaClient, service: SalesIndicatorsService, count: ReturnType<typeof prismaQueryCounter>;
  const org = uuid(), foreign = uuid(), actor = uuid();
  const now = new Date("2026-12-30T15:00:00Z");
  const d = (iso: string) => new Date(iso);
  const id: Record<string, string> = {};
  let cable: any, plug: any, customer: any;

  const line = async (key: string, product: any, quantity: number, shippedQuantity: number, orgId = org) => {
    const created = await db.salesOrderLine.create({
      data: {
        orgId, salesOrderId: id[key], productId: product.id, sku: product.sku, name: product.name, quantity, shippedQuantity,
        unitPriceCents: product.saleCents, unitCostCents: 100, totalCents: product.saleCents * quantity,
      },
    });
    id[`${key}:${product.sku}`] = created.id;
  };
  const order = async (key: string, lines: Array<[any, number, number]>, data: Record<string, any>, orgId = org) => {
    const subtotalCents = lines.reduce((sum, [product, quantity]) => sum + product.saleCents * quantity, 0);
    const { discountCents = 0, shippingCents = 0 } = data;
    const created = await db.salesOrder.create({
      data: { orgId, entryKey: uuid(), currency: "BRL", actorUserId: actor, subtotalCents, totalCents: subtotalCents - discountCents + shippingCents, ...data } as any,
    });
    id[key] = created.id;
    for (const [product, quantity, shippedQuantity] of lines) await line(key, product, quantity, shippedQuantity, orgId);
  };
  const ship = async (key: string, orderKey: string, shippedAt: string, lines: Array<[any, number]>) => {
    const shipment = await db.shipment.create({ data: { orgId: org, salesOrderId: id[orderKey], entryKey: uuid(), requestHash: "x", actorUserId: actor, shippedAt: d(shippedAt) } });
    id[key] = shipment.id;
    for (const [product, quantity] of lines)
      await db.shipmentLine.create({ data: { orgId: org, shipmentId: shipment.id, orderLineId: id[`${orderKey}:${product.sku}`], quantity } });
  };
  const giveBack = async (key: string, orderKey: string, createdAt: string, product: any, creditCents: number, condition: "SELLABLE" | "DAMAGED") => {
    const created = await db.salesReturn.create({ data: { orgId: org, salesOrderId: id[orderKey], entryKey: uuid(), reason: "Teste", creditCents, currency: "BRL", actorUserId: actor, createdAt: d(createdAt) } });
    id[key] = created.id;
    await db.salesReturnLine.create({ data: { orgId: org, returnId: created.id, orderLineId: id[`${orderKey}:${product.sku}`], productId: product.id, quantity: 1, condition, creditCents } });
  };
  const all = async (query: { metric: Indicator; month?: string; day?: number; channel?: "orders" | "pos" }, orgId = org) => {
    const first = await service.records(orgId, { page: 1, ...query }, now);
    const items = [...first.items];
    for (let page = 2; page <= first.pages; page += 1) items.push(...(await service.records(orgId, { ...query, page }, now)).items);
    return { ...first, items };
  };
  const sum = (rows: Array<{ cents: number }>) => rows.reduce((total, row) => total + row.cents, 0);

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } }, log: [{ emit: "event", level: "query" }] });
    count = prismaQueryCounter(db);
    service = new SalesIndicatorsService(db as any);
    await db.organization.createMany({ data: [org, foreign].map((key) => ({ id: key, name: key, slug: key, currency: "BRL", timezone: "America/Sao_Paulo" })) });
    const product = (sku: string, saleCents: number, orgId = org) => db.inventoryProduct.create({ data: { orgId, sku, name: sku, currency: "BRL", onHand: 100, saleCents, costCents: 100 } });
    cable = await product("CABO", 1000);
    plug = await product("PLUGUE", 333);
    const other = await product("CABO", 7777, foreign);
    customer = await db.customer.create({ data: { orgId: org, name: "Ateliê Sol", phone: "11900000601" } });

    // Três envios, desconto de R$ 1,00 e frete de R$ 5,00. O primeiro sai às 22h de 30/11 em São Paulo (01h de 01/12 em UTC).
    await order("parts", [[cable, 3, 3], [plug, 3, 3]], { discountCents: 100, shippingCents: 500, customerId: customer.id, status: "FULFILLED", createdAt: d("2026-11-28T12:00:00Z"), fulfilledAt: d("2026-12-06T12:00:00Z") });
    await ship("s1", "parts", "2026-12-01T01:00:00Z", [[plug, 1]]);
    await ship("s2", "parts", "2026-12-05T12:00:00Z", [[cable, 2]]);
    await ship("s3", "parts", "2026-12-06T12:00:00Z", [[cable, 1], [plug, 2]]);
    // Aberto, enviado em parte.
    await order("open", [[cable, 6, 2]], { shippingCents: 900, customerId: customer.id, createdAt: d("2026-12-09T12:00:00Z") });
    await ship("s4", "open", "2026-12-10T12:00:00Z", [[cable, 2]]);
    await order("canceled", [[cable, 1, 0]], { status: "CANCELED", canceledAt: d("2026-12-03T13:00:00Z"), createdAt: d("2026-12-03T12:00:00Z") });
    // Concluído antes de existir o registro de envios.
    await order("legacy", [[cable, 2, 2]], { discountCents: 1, shippingCents: 300, status: "FULFILLED", createdAt: d("2026-11-03T12:00:00Z"), fulfilledAt: d("2026-11-20T12:00:00Z") });
    await order("dollar", [[cable, 9, 0]], { currency: "USD", createdAt: d("2026-12-08T12:00:00Z") });
    await order("foreign", [[other, 1, 0]], { createdAt: d("2026-12-08T12:00:00Z") }, foreign);

    const session = await db.cashRegisterSession.create({ data: { orgId: org, operatorUserId: actor, currency: "BRL", openingCashCents: 5000, openEntryKey: uuid() } });
    // A venda do PDV e os pagamentos dela entram juntos: o banco confere que somam o total.
    id.counter = uuid();
    await db.$executeRaw`
      WITH sale AS (
        INSERT INTO "SalesOrder" (id, "orgId", "entryKey", channel, "cashSessionId", currency, "subtotalCents", "discountCents", "totalCents", "actorUserId", status, "createdAt", "fulfilledAt")
        VALUES (${id.counter}, ${org}, ${uuid()}, 'POS', ${session.id}, 'BRL', 1333, 33, 1300, ${actor}, 'FULFILLED', timestamp '2026-12-12 12:00:00', timestamp '2026-12-12 12:00:00')
        RETURNING id
      )
      INSERT INTO "PosPayment" (id, "orgId", "sessionId", "salesOrderId", method, "amountCents", "tenderedCents", "createdAt")
      SELECT gen_random_uuid()::text, ${org}, ${session.id}, sale.id, p.method::"PaymentMethod", p.cents, p.tendered, timestamp '2026-12-12 12:00:00'
      FROM sale, (VALUES ('PIX', 800, NULL::int), ('CASH', 500, 500)) AS p(method, cents, tendered)`;
    await line("counter", cable, 1, 1);
    await line("counter", plug, 1, 1);
    await ship("s5", "counter", "2026-12-12T12:00:00Z", [[cable, 1], [plug, 1]]);
    await giveBack("r2", "counter", "2026-12-14T12:00:00Z", plug, 325, "SELLABLE");
    const refund = (method: "PIX" | "CASH", amountCents: number, data: Record<string, any>) =>
      db.posRefund.create({ data: { orgId: org, salesOrderId: id.counter, salesReturnId: id.r2, method, amountCents, reason: "Teste", entryKey: uuid(), requestHash: "x", authorizedByUserId: actor, status: "PENDING_CONFIRMATION", ...data } as any });
    await refund("CASH", 200, { sessionId: session.id, status: "CONFIRMED" });
    await refund("PIX", 100, {});
    // No caixa, o horário é sempre o do banco. Aqui ele é reposto sem os gatilhos, para o teste não depender da data de hoje.
    await db.$executeRawUnsafe(`
      DO $$ BEGIN
        SET LOCAL session_replication_role = replica;
        UPDATE "PosPayment" SET "createdAt" = '2026-12-12 12:00:00' WHERE "orgId" = '${org}';
        UPDATE "PosRefund" SET "createdAt" = '2026-12-15 12:00:00' WHERE "orgId" = '${org}';
        UPDATE "PosRefund" SET "confirmedAt" = '2026-12-15 12:00:00' WHERE "orgId" = '${org}' AND status = 'CONFIRMED';
      END $$`);

    const charge = async (salesOrderId: string | null, amountCents: number, paidAt: string) => {
      const created = await db.charge.create({ data: { orgId: org, customerId: customer.id, salesOrderId, amountCents, currency: "BRL", dueDate: d("2026-12-20T12:00:00Z") } });
      return db.payment.create({ data: { orgId: org, chargeId: created.id, amountCents, method: "PIX", paidAt: d(paidAt) } });
    };
    // Pago às 23h30 de 20/12 em São Paulo (21/12 em UTC).
    const paid = await charge(id.parts, 4399, "2026-12-21T02:30:00Z");
    id.payment = paid.id;
    await charge(null, 5000, "2026-12-20T12:00:00Z"); // serviço: fora do Comercial
    const reversal = (amountCents: number, refundedAt: string, reversedAt?: string) =>
      db.paymentRefund.create({ data: { orgId: org, paymentId: paid.id, providerRefundId: uuid(), providerEventId: uuid(), amountCents, currency: "BRL", refundedAt: d(refundedAt), ...(reversedAt ? { reversedAt: d(reversedAt) } : {}) } });
    await reversal(400, "2026-12-22T12:00:00Z");
    await reversal(99, "2026-12-23T12:00:00Z", "2026-12-23T13:00:00Z");
    await giveBack("r1", "parts", "2026-12-24T12:00:00Z", cable, 975, "DAMAGED");
  });

  afterAll(async () => {
    const where = { orgId: { in: [org, foreign] } };
    for (const model of ["paymentRefund", "payment", "charge", "posRefund", "posPayment", "salesReturnLine", "salesReturn", "shipmentLine", "shipment", "salesOrderLine", "salesOrder", "cashRegisterSession", "customer", "inventoryProduct"])
      await (db as any)[model].deleteMany({ where });
    await db.organization.deleteMany({ where: { id: { in: [org, foreign] } } });
    await db.$disconnect();
  });

  it("counts each fact by its own rule and date", async () => {
    const { indicators, ...month } = await service.summary(org, { month: "2026-12" }, now);
    expect(month).toMatchObject({ month: "2026-12", previousMonth: "2026-11", today: "2026-12-30", comparedDays: 30, currency: "BRL", otherCurrencyOrders: 1 });
    // Pedido em aberto R$ 69,00 e venda do PDV R$ 13,00; cancelado e outra moeda ficam fora.
    expect(indicators.registered).toMatchObject({ cents: 8200, records: 2, byOrigin: { orders: 6900, pos: 1300 }, previousCents: 4399 + 2299 });
    // Envios parciais com a parte do desconto e sem frete: 1950 + 1624 + 2000, e 1300 no balcão.
    expect(indicators.shipped).toMatchObject({ cents: 6874, records: 4, byOrigin: { orders: 5574, pos: 1300 }, previousCents: 325 + 1999 });
    // Cobrança 4399 − 400, PDV 1300 − 200. Estorno revertido, a confirmar e cobrança de serviço ficam fora.
    expect(indicators.received).toMatchObject({ cents: 5099, records: 3, refunds: 2, byOrigin: { orders: 3999, pos: 1100 }, previousCents: 0, changePct: null });
    expect(indicators.returned).toMatchObject({ cents: 1300, records: 2, byOrigin: { orders: 975, pos: 325 } });
    expect(indicators.shipped.changePct).toBe(195.8);
  });

  it("places every fact on the civil day of the company and leaves future days empty", async () => {
    const { indicators } = await service.summary(org, { month: "2026-12" }, now);
    const day = (metric: Indicator, date: string) => indicators[metric].days.find((item) => item.date === date)!;
    expect(day("shipped", "2026-12-01").cents).toBe(0); // 22h de 30/11
    expect(day("received", "2026-12-20").cents).toBe(4399);
    expect(day("received", "2026-12-21").cents).toBe(0);
    expect(day("received", "2026-12-22").cents).toBe(-400);
    expect(day("registered", "2026-12-31")).toMatchObject({ cents: null, previousCents: null }); // novembro não tem dia 31
    const november = await service.summary(org, { month: "2026-11" }, now);
    expect(november).toMatchObject({ today: null, comparedDays: null });
    expect(november.indicators.shipped.days.at(-1)).toMatchObject({ date: "2026-11-30", cents: 325 });
  });

  it("adds up: list, days, origins and total are the same number, in every page, day and channel", async () => {
    for (const month of ["2026-11", "2026-12"]) for (const channel of [undefined, "orders", "pos"] as const) {
      const { indicators } = await service.summary(org, { month, channel }, now);
      for (const metric of INDICATORS) {
        const number = indicators[metric], list = await all({ metric, month, channel });
        expect(sum(list.items)).toBe(number.cents);
        expect(list).toMatchObject({ cents: number.cents, records: number.records, refunds: number.refunds, byOrigin: number.byOrigin, total: number.records + number.refunds });
        expect(number.days.reduce((total, item) => total + (item.cents ?? 0), 0)).toBe(number.cents);
        expect(number.byOrigin.orders + number.byOrigin.pos).toBe(number.cents);
        for (const item of number.days) if (item.cents) expect((await all({ metric, month, channel, day: Number(item.date.slice(8)) })).cents).toBe(item.cents);
      }
    }
  });

  it("splits the discount so that the shipments of an order add up to its goods minus the discount", async () => {
    const detail = await service.order(org, id.parts);
    const shipped = detail.history.filter((entry) => entry.metric === "shipped");
    expect(shipped.map(({ id: shipment, month, grossCents, cents, units }) => ({ shipment, month, grossCents, cents, units }))).toEqual([
      { shipment: id.s1, month: "2026-11", grossCents: 333, cents: 325, units: 1 },
      { shipment: id.s2, month: "2026-12", grossCents: 2000, cents: 1950, units: 2 },
      { shipment: id.s3, month: "2026-12", grossCents: 1666, cents: 1624, units: 3 },
    ]);
    expect(sum(shipped)).toBe(detail.subtotalCents - detail.discountCents);
  });

  it("uses the order itself as the origin of goods sent before shipments were recorded", async () => {
    const { items } = await all({ metric: "shipped", month: "2026-11" });
    expect(items.map(({ kind, id: record, cents, units }) => ({ kind, record, cents, units }))).toEqual([
      { kind: "SHIPMENT", record: id.s1, cents: 325, units: 1 },
      { kind: "ORDER", record: id.legacy, cents: 1999, units: 2 },
    ]);
    const detail = await service.order(org, id.legacy);
    expect(detail.history.find((entry) => entry.metric === "shipped")).toMatchObject({ kind: "ORDER", grossCents: 2000, cents: 1999, pieces: [{ name: "CABO", quantity: 2 }] });
  });

  it("ranks the products by the same shipped value, already discounted", async () => {
    const { topProducts, indicators } = await service.summary(org, { month: "2026-12" }, now);
    expect(topProducts.map(({ sku, units }) => [sku, units])).toEqual([["CABO", 6], ["PLUGUE", 3]]);
    expect(sum(topProducts)).toBe(indicators.shipped.cents);
  });

  it("explains an order: history by month, pending refund that does not count yet and what is left to ship", async () => {
    const counter = await service.order(org, id.counter);
    expect(counter).toMatchObject({ pos: true, customer: null, pendingUnits: 0, pendingRefunds: [{ cents: 100, method: "PIX" }] });
    expect(counter.history.filter((entry) => entry.metric === "received").map((entry) => [entry.kind, entry.cents, entry.method]).sort()).toEqual([["POS_PAYMENT", 500, "CASH"], ["POS_PAYMENT", 800, "PIX"], ["POS_REFUND", -200, "CASH"]]);
    expect(counter.history.find((entry) => entry.metric === "returned")).toMatchObject({ id: id.r2, grossCents: 333, cents: 325, units: 1, damagedUnits: 0, pieces: [{ name: "PLUGUE", quantity: 1 }] });
    expect(await service.order(org, id.open)).toMatchObject({ pos: false, customer: { name: "Ateliê Sol" }, units: 6, pendingUnits: 4, history: [{ metric: "registered", cents: 6900 }, { metric: "shipped", cents: 2000 }] });
    const paid = (await service.order(org, id.parts)).history.filter((entry) => entry.metric === "received");
    expect(paid.map(({ kind, cents }) => [kind, cents])).toEqual([["PAYMENT", 4399], ["REFUND", -400]]);
    expect(paid[0].chargeId).toBe(paid[1].chargeId);
  });

  it("tells what happened at the counter in the order it happened", async () => {
    const story = (await service.order(org, id.counter)).history.map((entry) => entry.kind);
    expect(story).toEqual(["POS_SALE", "SHIPMENT", "POS_PAYMENT", "POS_PAYMENT", "RETURN", "POS_REFUND"]);
    // O banco carimba o pagamento e o estorno com o começo da transação: antes, por milissegundos, da venda e da devolução.
    const at = (ms: number) => new Date(Date.parse("2026-12-12T12:00:00.000Z") + ms);
    const fact = (metric: Indicator, kind: string, ms: number) => ({ metric, kind, id: kind, at: at(ms) });
    const history = [fact("received", "POS_REFUND", 60_000), fact("received", "POS_PAYMENT", 0), fact("returned", "RETURN", 60_008), fact("shipped", "SHIPMENT", 9), fact("registered", "POS_SALE", 5)];
    const ordered = inOrder(history, { pos: true, createdAt: at(5) }, () => at(60_008));
    expect(ordered.map((entry) => entry.kind)).toEqual(["POS_SALE", "SHIPMENT", "POS_PAYMENT", "RETURN", "POS_REFUND"]);
    expect(ordered.map((entry) => entry.at)).toEqual([at(5), at(9), at(0), at(60_008), at(60_000)]); // as datas gravadas não mudam
    // Num pedido, um sinal pago antes do envio continua antes dele.
    const deposit = [fact("shipped", "SHIPMENT", 20), fact("received", "PAYMENT", 10), fact("registered", "ORDER", 0)];
    expect(inOrder(deposit, { pos: false, createdAt: at(0) }, () => undefined).map((entry) => entry.kind)).toEqual(["ORDER", "PAYMENT", "SHIPMENT"]);
  });

  it("never lets a sale enter twice: each one is received either at the counter or by its charge", async () => {
    await expect(db.charge.create({ data: { orgId: org, customerId: customer.id, salesOrderId: id.counter, amountCents: 1300, currency: "BRL", dueDate: now } })).rejects.toThrow(/já foi recebida no caixa/);
    const { items } = await all({ metric: "received", month: "2026-12" });
    const paths = new Map<string, Set<string>>();
    for (const item of items) paths.set(item.orderId, (paths.get(item.orderId) ?? new Set()).add(item.kind.startsWith("POS_") ? "counter" : "charge"));
    for (const path of paths.values()) expect(path.size).toBe(1);
  });

  it("isolates companies and currencies and refuses what does not exist", async () => {
    const other = await service.summary(foreign, { month: "2026-12" }, now);
    expect(other.indicators.registered.cents).toBe(7777);
    expect(other.indicators.received).toMatchObject({ cents: 0, records: 0 });
    expect(other.topProducts).toEqual([]);
    await expect(service.order(foreign, id.parts)).rejects.toThrow("Pedido não encontrado");
    await expect(service.order(org, id.dollar)).rejects.toThrow("Pedido não encontrado");
    await expect(service.summary(org, { month: "2026-13" }, now)).rejects.toThrow("Mês inválido");
    await expect(service.records(org, { metric: "shipped", month: "2026-11", day: 31, page: 1 }, now)).rejects.toThrow("Dia inválido");
  });

  it("pages in the database, eight at a time, without repeating or losing a record, with a fixed number of reads", async () => {
    const few = await count(() => service.summary(org, { month: "2026-12" }, now));
    await db.$executeRaw`
      INSERT INTO "SalesOrder" (id, "orgId", "entryKey", currency, "subtotalCents", "totalCents", "actorUserId", "createdAt")
      SELECT gen_random_uuid()::text, ${org}, gen_random_uuid()::text, 'BRL', 100, 100, ${actor}, timestamp '2026-10-05 12:00:00' + (n % 7) * interval '1 day'
      FROM generate_series(1, 5000) n`;
    // Em uso, o autovacuum atualiza as estatísticas; logo após a carga, o resumo sairia com um plano muito mais lento.
    await db.$executeRaw`ANALYZE "SalesOrder"`;
    const first = await count(() => service.records(org, { metric: "registered", month: "2026-10", page: 1 }, now));
    expect(first.result).toMatchObject({ total: 5000, cents: 500_000, pages: 625 });
    expect(first.result.items).toHaveLength(8);
    expect(first.queries).toBeLessThanOrEqual(3);
    const seen = new Set<string>();
    for (const page of [1, 2, 3, 624, 625]) for (const item of (await service.records(org, { metric: "registered", month: "2026-10", page }, now)).items) seen.add(item.id);
    expect(seen.size).toBe(40);
    expect((await service.records(org, { metric: "registered", month: "2026-10", page: 9999 }, now)).page).toBe(625);
    const many = await count(() => service.summary(org, { month: "2026-10" }, now));
    expect(many.result.indicators.registered.cents).toBe(500_000);
    expect(many.queries).toBe(few.queries);
    expect(JSON.stringify(many.result).length).toBeLessThan(20_000); // agregado: não cresce com o número de vendas
  });
});
