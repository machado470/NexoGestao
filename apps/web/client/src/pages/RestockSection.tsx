import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { transientReadOptions } from "@/lib/read-query-retry";
import { AppSelect } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import type { Restock } from "@shared/commerce";
import { ReadState, muted, panel } from "./CommercePages";

const statusLabel: Record<Restock["items"][number]["status"], string> = {
  RUPTURE: "Ruptura",
  BELOW_LEAD_TIME: "Cobertura menor que o prazo",
  BELOW_MINIMUM: "Abaixo do mínimo",
  OK: "Cobertura suficiente",
  NO_DEMAND: "Sem consumo na janela",
};
const statusTone: Record<Restock["items"][number]["status"], string> = {
  RUPTURE: "border-[var(--danger)] text-[var(--danger)]",
  BELOW_LEAD_TIME: "border-[var(--accent-primary)] bg-[var(--accent-soft)]",
  BELOW_MINIMUM: "border-[var(--accent-primary)]",
  OK: "border-[var(--border-subtle)]",
  NO_DEMAND: "border-[var(--border-subtle)] text-[var(--text-muted)]",
};

/** ECOM-18 — sugestão de reposição explicável. Somente leitura: nenhuma compra é criada automaticamente. */
export function RestockSection({ active, onBuy, onBuyMany }: { active: boolean; onBuy?: (item: Restock["items"][number]) => void; onBuyMany?: (items: Restock["items"]) => void }) {
  const [windowDays, setWindowDays] = useState(30);
  const restock = trpc.commerce.restock.useQuery({ windowDays, reviewDays: 7 }, { ...transientReadOptions, enabled: active });
  const data = restock.data;
  const actionable = data?.items.filter(i => i.suggestedQuantity > 0) ?? [];
  const rest = data?.items.filter(i => i.suggestedQuantity === 0) ?? [];
  // F2 · Lote 6: sugestões do mesmo fornecedor viram uma compra só (a pessoa revisa e confirma no formulário).
  // F2 · Lote 7: agrupa pelo identificador do fornecedor (dois cadastros com o mesmo nome não se misturam).
  const bySupplier = [...actionable.reduce((groups, item) => {
    if (!item.supplierName) return groups;
    const key = item.supplierId ?? `nome:${item.supplierName}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
    return groups;
  }, new Map<string, Restock["items"]>())].filter(([, items]) => items.length > 1);
  return (
    <section aria-labelledby="restock-title" className={`${panel} space-y-3`}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="restock-title" className="text-lg font-semibold">
            Sugestão de reposição
          </h2>
          <p className={muted}>Somente sugestão: nenhuma compra é criada automaticamente.</p>
        </div>
        <label className="grid gap-1 text-sm font-medium">
          <span>Janela de consumo</span>
          <AppSelect
            ariaLabel="Janela de consumo"
            value={String(windowDays)}
            onValueChange={v => setWindowDays(Number(v))}
            options={[
              { value: "14", label: "14 dias" },
              { value: "30", label: "30 dias" },
              { value: "60", label: "60 dias" },
              { value: "90", label: "90 dias" },
            ]}
          />
        </label>
      </div>
      <ReadState query={restock}>
        {data ? (
          <>
            {onBuyMany && bySupplier.length ? (
              <div role="group" aria-label="Compras por fornecedor" data-restock-groups className="flex min-w-0 flex-wrap gap-2">
                {bySupplier.map(([supplier, items]) => (
                  <Button key={supplier} className="nexo-brand-action min-h-11" onClick={() => onBuyMany(items)}>
                    Comprar {items.length} itens de {items[0].supplierName}
                  </Button>
                ))}
              </div>
            ) : null}
            {actionable.length === 0 ? (
              <p className="text-sm">Nenhum produto precisa de reposição pelas regras atuais.</p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {actionable.map(item => (
                  <li key={item.productId} className="min-w-0 space-y-2 rounded-xl border border-[var(--border-subtle)] p-3">
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0">
                        <strong className="block break-words">{item.name}</strong>
                        <span className={muted}>{item.sku}</span>
                      </span>
                      <span className={`rounded-lg border px-2 py-0.5 text-xs ${statusTone[item.status]}`}>
                        {statusLabel[item.status]}
                      </span>
                    </div>
                    <p className="text-sm">
                      Comprar <strong className="text-lg tabular-nums">{item.suggestedQuantity}</strong> un.
                      {item.supplierName ? ` · ${item.supplierName} (${item.leadTimeDays} dia(s))` : " · sem prazo de fornecedor cadastrado"}
                    </p>
                    <p className={muted}>
                      Cobertura atual:{" "}
                      {item.coverageDays === null ? "sem consumo para estimar" : `${item.coverageDays} dia(s)`}
                    </p>
                    <details className="text-sm">
                      <summary className="min-h-11 cursor-pointer py-2">Como foi calculado</summary>
                      <ul className="list-disc space-y-1 pl-5 text-[var(--text-muted)]">
                        {item.reasons.map(reason => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </details>
                    {onBuy ? <Button variant="outline" className="min-h-11" onClick={() => onBuy(item)}>Montar compra</Button> : null}
                  </li>
                ))}
              </ul>
            )}
            {rest.length ? (
              <details className="text-sm">
                <summary className="min-h-11 cursor-pointer py-2">Demais produtos ({rest.length})</summary>
                <ul className="space-y-1">
                  {rest.map(item => (
                    <li key={item.productId} className="flex min-w-0 flex-wrap justify-between gap-2">
                      <span className="min-w-0 truncate">
                        {item.sku} · {item.name}
                      </span>
                      <span className={muted}>
                        {statusLabel[item.status]}
                        {item.coverageDays !== null ? ` · ${item.coverageDays} dia(s)` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <p className="text-xs text-[var(--text-muted)]">
              {data.formula}. {data.demandDefinition}
            </p>
          </>
        ) : null}
      </ReadState>
    </section>
  );
}
