import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Comercial · Lote 5 — Separação e envio tem um modelo só; fila, contagens e páginas são da API; o envio sai só da bancada.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("./PickingPage.tsx");
const queue = read("../components/shipping/ShippingQueue.tsx");
const bench = read("../components/shipping/PickingBench.tsx");
const shipments = read("../components/shipping/Shipments.tsx");
const storage = read("../components/shipping/picking-storage.ts");
const commerce = read("./CommercePages.tsx");

describe("Separação e envio — um modelo só", () => {
  it("não guarda a tela anterior e usa as mesmas peças das outras áreas", () => {
    for (const source of [page, queue, bench, shipments]) {
      expect(source).not.toMatch(/premiumSkin|isPremiumSkinEnabled/);
      // Contrato das abas anteriores: nenhuma tela atual o lê.
      expect(source).not.toMatch(/commerce\.(pickingQueue|pickingOrder|fulfillSalesOrder)\b/);
    }
    expect(page).toContain("<BesideDetail");
    expect(page).not.toContain("<aside");
    for (const source of [queue, shipments]) {
      expect(source).toContain("<SituationFilter");
      expect(source).toContain("useExistingPage(page, setPage,");
      expect(source).toContain("enabled: active");
    }
  });

  it("lê cada parte só quando ela está aberta e pelo identificador", () => {
    expect(page).not.toMatch(/commerce\.\w+\.useQuery/);
    expect(bench).toContain("commerce.shippingOrder.useQuery({ id }");
    expect(shipments).toContain("commerce.shipment.useQuery({ id }");
    for (const key of ["order", "shipment", "q"]) expect(page).toContain(`params.get("${key}")`);
  });
});

describe("Separação e envio — um caminho de envio", () => {
  it("Pedidos leva à bancada e não envia por conta própria", () => {
    expect(commerce).not.toMatch(/fulfillSalesOrder|Expedir pedido|Confirmar expedição/);
    expect(commerce).toContain("href={`/picking?order=${order.id}`}");
    expect(commerce).toContain("href={`/picking?shipment=${sh.id}`}");
    expect([page, queue, bench, shipments].filter(source => source.includes("shipSalesOrder"))).toEqual([bench]);
  });

  it("repete o mesmo envio com a mesma chave", () => {
    expect(bench).toContain("if (keyRef.current?.fingerprint !== fingerprint) keyRef.current = { fingerprint, key: crypto.randomUUID() };");
    expect(bench).toContain("ship.mutateAsync({ id: order.id, entryKey: keyRef.current.key, ...payload })");
  });

  it("conferir tudo passa por uma confirmação que só muda a conferência", () => {
    expect(bench).toContain('onClick={() => setConfirmAll(done === total ? "clear" : "fill")}');
    const confirm = bench.slice(bench.indexOf("open={confirmAll !== null}"), bench.indexOf("onCancel={() => setConfirmAll(null)}"));
    expect(confirm).toContain("O envio não é feito agora");
    expect(confirm).not.toMatch(/submit\(|mutateAsync|setStep/);
  });

  it("a correção de rastreio não tem como mexer em itens, estoque ou cobrança", () => {
    const call = shipments.slice(shipments.indexOf("const form = useCommerceForm("), shipments.indexOf("onChanged\n  );"));
    expect(call).toContain("update.mutateAsync({ id, ...payload })");
    expect(call).not.toMatch(/lines|quantity|charge|entryKey/);
  });
});

describe("Separação e envio — conferência guardada", () => {
  it("fica na memória por empresa e usuário e só com identificadores e quantidades", () => {
    expect(storage).toContain("operationalMemoryKey(identity?.organizationId, identity?.id, PREFIX + orderId)");
    expect(storage.match(/localStorage\.setItem/g)).toHaveLength(1);
    // Transportadora, rastreio e observação não são guardados: sair com eles preenchidos pede confirmação.
    expect(bench).toContain("toDraft(order, counts, Date.now())");
    expect(bench).toContain("const dirty = typed || (!stored && done > 0);");
  });
});
