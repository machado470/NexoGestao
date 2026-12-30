import { describe, expect, it } from "vitest";
import {
  benchNeeds, countProduct, counted, hasLooseKitPieces, pickingUnavailable, pieces, readyUnits, restoreDraft, scan, toDraft, waitingDays, waitingText,
  type Counts, type ScanResult,
} from "./picking-rules";

const product = (id: string, sku: string, barcode: string | null = null, binLocation: string | null = null) => ({ productId: id, sku, name: `Produto ${sku}`, barcode, binLocation });
const cable = product("cabo", "CABO", "789001", "A-10");
const plug = product("plug", "PLUGUE", "789002", "A-2");
const tape = product("fita", "FITA", "789DUP");
const simple = (id: string, item: ReturnType<typeof product>, quantity: number, shippedQuantity = 0) =>
  ({ id, ...item, kind: "SIMPLE", quantity, shippedQuantity, pending: quantity - shippedQuantity, components: [] });
const kit = (id: string, sku: string, quantity: number, components: [ReturnType<typeof product>, number][], shippedQuantity = 0) =>
  ({ id, ...product(`k-${sku}`, sku), kind: "KIT", quantity, shippedQuantity, pending: quantity - shippedQuantity, components: components.map(([item, quantityPerKit]) => ({ ...item, quantityPerKit })) });
const order = (lines: ReturnType<typeof simple>[] | any[], sharedBarcodes: any[] = []) => ({ lines, sharedBarcodes }) as Parameters<typeof scan>[0];
/** 2 cabos avulsos, 2 kits (2 cabos + 1 plugue) e 1 kit (1 cabo + 2 fitas): o cabo aparece em três itens. */
const shared = order([simple("l1", cable, 2), kit("l2", "KIT-T", 2, [[cable, 2], [plug, 1]]), kit("l3", "KIT-Q", 1, [[cable, 1], [tape, 2]])]);
const read = (target: typeof shared, counts: Counts, ...codes: string[]) =>
  codes.reduce<{ counts: Counts; last: ScanResult | null }>((state, code) => {
    const result = scan(target, benchNeeds(target), state.counts, code);
    return { counts: result.kind === "counted" ? result.counts : state.counts, last: result };
  }, { counts, last: null });

describe("Separação: o que coletar", () => {
  it("segue a ordem natural dos endereços, com os componentes do kit e o avulso antes do kit", () => {
    expect(benchNeeds(shared).map(need => [need.key, need.binLocation, need.need, need.kit?.sku ?? null])).toEqual([
      ["l2:plug", "A-2", 2, "KIT-T"], ["l1", "A-10", 2, null], ["l3:cabo", "A-10", 1, "KIT-Q"], ["l2:cabo", "A-10", 4, "KIT-T"], ["l3:fita", null, 2, "KIT-Q"],
    ]);
  });

  it("não mostra o que já foi enviado e nunca conta além do que falta", () => {
    const partial = order([simple("a", cable, 5, 5), simple("b", plug, 3, 1)]);
    const needs = benchNeeds(partial);
    expect(needs.map(need => [need.key, need.need])).toEqual([["b", 2]]);
    expect(counted(needs[0], { b: 9 })).toBe(2);
    expect(counted(needs[0], { b: -3 })).toBe(0);
    expect(counted(needs[0], { b: Number.NaN })).toBe(0);
    expect(pieces(needs, { a: 5, b: 1 })).toEqual({ done: 1, total: 2 });
  });
});

describe("Separação: leitura", () => {
  it("aceita o código do componente e distribui o compartilhado entre os itens, sem contar em dobro", () => {
    const { counts, last } = read(shared, {}, "789001", "789001", "789001", "789001");
    expect(counts).toEqual({ l1: 2, "l3:cabo": 1, "l2:cabo": 1 });
    expect(last).toMatchObject({ kind: "counted", key: "l2:cabo", message: "Produto CABO: 1 de 4, para Produto KIT-T." });
    const full = read(shared, {}, ...Array<string>(7).fill("789001"));
    expect(pieces(benchNeeds(shared), full.counts).done).toBe(7);
    expect(read(shared, full.counts, "789001").last).toEqual({ kind: "complete", message: "Produto CABO já está completo." });
  });

  it("libera o kit só com o conjunto completo", () => {
    const needs = benchNeeds(shared);
    const loose = { "l2:cabo": 3, "l2:plug": 2 };
    expect(readyUnits(needs, loose).get("l2")).toBe(1);
    expect(hasLooseKitPieces(needs, loose)).toBe(true);
    expect(readyUnits(needs, { "l2:cabo": 4 }).get("l2")).toBe(0);
    expect(hasLooseKitPieces(needs, { "l2:cabo": 4, "l2:plug": 2 })).toBe(false);
    expect([...readyUnits(needs, { l1: 1 }).entries()].sort()).toEqual([["l1", 1], ["l2", 0], ["l3", 0]]);
  });

  it("o SKU do kit confere um conjunto e aproveita as peças soltas", () => {
    const { counts, last } = read(shared, { "l2:cabo": 1 }, "kit-t");
    expect(counts).toEqual({ "l2:cabo": 2, "l2:plug": 1 });
    expect(last).toMatchObject({ kind: "counted", message: "Produto KIT-T: 1 de 2." });
    expect(read(shared, counts, "KIT-T", "KIT-T").last).toMatchObject({ kind: "complete" });
  });

  it("recusa código que não é do pedido e ignora espaços e maiúsculas", () => {
    expect(read(shared, {}, " 789999 ").last).toEqual({ kind: "unknown", message: "O código 789999 não está neste pedido." });
    expect(read(shared, {}, " cabo ").counts).toEqual({ l1: 1 });
  });
});

describe("Separação: código de barras repetido", () => {
  const twin = product("gemeo", "GEMEO", "789dup");
  const both = order([simple("a", tape, 1), simple("b", twin, 1)], [{ barcode: "789DUP", products: [tape, twin].map(({ productId, sku, name }) => ({ productId, sku, name })) }]);

  it("nunca escolhe sozinho entre dois produtos do pedido, nem quando um deles já está completo", () => {
    for (const counts of [{}, { a: 1 }] as Counts[]) {
      const { last, counts: after } = read(both, counts, "789DUP");
      expect(last).toMatchObject({ kind: "choose", code: "789DUP", candidates: [{ sku: "FITA" }, { sku: "GEMEO" }] });
      expect(after).toBe(counts);
    }
  });

  it("pergunta também quando o outro produto não está no pedido, e não conta o produto errado", () => {
    const outside = order([simple("a", tape, 2)], both.sharedBarcodes);
    const { last } = read(outside, {}, "789dup");
    expect(last).toMatchObject({ kind: "choose", candidates: [{ sku: "FITA" }, { sku: "GEMEO" }] });
    const [mine, other] = (last as Extract<ScanResult, { kind: "choose" }>).candidates;
    expect(countProduct(outside, benchNeeds(outside), {}, other)).toEqual({ kind: "unknown", message: "Produto GEMEO (GEMEO) não está neste pedido." });
    expect(countProduct(outside, benchNeeds(outside), {}, mine)).toMatchObject({ kind: "counted", counts: { a: 1 } });
  });

  it("o SKU já identifica o produto: não pergunta", () => {
    expect(read(both, {}, "GEMEO").counts).toEqual({ b: 1 });
  });

  it("pergunta quando o SKU de um produto é o código de barras de outro", () => {
    const crossed = order([simple("a", product("x", "789003"), 1), simple("b", product("y", "OUTRO", "789003"), 1)]);
    expect(read(crossed, {}, "789003").last).toMatchObject({ kind: "choose" });
  });
});

describe("Separação: conferência guardada", () => {
  const draft = toDraft(shared, { l1: 1, "l2:cabo": 2, "l2:plug": 1, "l3:fita": 2 }, 1000)!;

  it("guarda só identificadores e quantidades", () => {
    expect(draft).toMatchObject({ v: 1, at: 1000, total: 11, counts: { l1: 1, "l2:cabo": 2, "l2:plug": 1, "l3:fita": 2 } });
    expect(JSON.stringify(draft)).not.toMatch(/Produto|CABO|KIT|789/);
    expect(toDraft(shared, {}, 1000)).toBeNull();
  });

  it("volta igual quando o pedido não mudou", () => {
    expect(restoreDraft(shared, draft)).toEqual({ counts: draft.counts, discarded: false });
  });

  it.each([
    ["outra pessoa enviou parte do item", [simple("l1", cable, 2, 1), shared.lines[1], shared.lines[2]], ["l2:cabo", "l2:plug", "l3:fita"]],
    ["a quantidade do pedido mudou", [simple("l1", cable, 9), shared.lines[1], shared.lines[2]], ["l2:cabo", "l2:plug", "l3:fita"]],
    ["a composição do kit mudou", [shared.lines[0], kit("l2", "KIT-T", 2, [[cable, 3], [plug, 1]]), shared.lines[2]], ["l1", "l3:fita"]],
    ["um componente foi trocado", [shared.lines[0], shared.lines[1], kit("l3", "KIT-Q", 1, [[cable, 1], [plug, 2]])], ["l1", "l2:cabo", "l2:plug"]],
    ["o item saiu do pedido", [shared.lines[1], shared.lines[2]], ["l2:cabo", "l2:plug", "l3:fita"]],
  ])("recomeça só o item alterado quando %s", (_name, lines, kept) => {
    const result = restoreDraft(order(lines), draft);
    expect(result.discarded).toBe(true);
    expect(Object.keys(result.counts).sort()).toEqual([...kept].sort());
  });

  it("não aceita quantidade adulterada acima do que falta", () => {
    expect(restoreDraft(shared, { ...draft, counts: { l1: 99 } })).toEqual({ counts: { l1: 2 }, discarded: true });
  });
});

describe("Separação: textos", () => {
  it("diz a situação registrada do pedido e nunca confunde enviado, cancelado e não encontrado", () => {
    expect(pickingUnavailable("FULFILLED")).toMatch(/já foi enviado/);
    expect(pickingUnavailable("CANCELED")).toMatch(/foi cancelado/);
    expect(pickingUnavailable("NOT_FOUND")).toMatch(/não encontrado/);
    for (const status of ["OPEN", "NOT_FOUND"] as const) expect(pickingUnavailable(status)).not.toMatch(/já foi|cancelado/);
  });
  it("conta a espera em dias do calendário", () => {
    expect(["2026-12-29", "2026-12-28", "2026-12-20", "2026-12-30"].map(day => waitingText(waitingDays(day, "2026-12-29")))).toEqual(["Chegou hoje", "Há 1 dia na fila", "Há 9 dias na fila", "Chegou hoje"]);
  });
});
