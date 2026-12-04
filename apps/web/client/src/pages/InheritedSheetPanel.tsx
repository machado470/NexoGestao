import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { effectiveRows, parentItemsOf, sheetKey, type EffectiveRow, type SheetRow } from "./ProductContentFields";

const muted = "text-sm text-[var(--text-muted)]";

const originLabel = { INHERITED: "Herdado do pai", OVERRIDDEN: "Sobrescrito", OWN: "Próprio da variação" } as const;

/**
 * ECOM-02 — ficha técnica efetiva da variação: a ficha do produto-pai é a base (nunca copiada); itens da variação
 * com o mesmo nome a substituem. "Sobrescrever" cria um item próprio a partir do herdado; "Restaurar herdado"
 * remove o item próprio. As alterações só são gravadas ao salvar o produto.
 */
export function InheritedSheetPanel({ productId, ownJson, onOwnChange }: { productId: string; ownJson: string; onOwnChange: (json: string) => void }) {
  const sheet = trpc.commerce.technicalSheet.useQuery({ productId }, { retry: false });
  if (sheet.isLoading) return <p role="status" className={muted}>Carregando ficha herdada…</p>;
  if (sheet.isError) return <p role="alert" className="text-sm text-[var(--danger)]">Não foi possível carregar a ficha técnica herdada.</p>;
  if (!sheet.data?.parent) return null;
  const own = JSON.parse(ownJson || "[]") as SheetRow[];
  const rows = effectiveRows(parentItemsOf(sheet.data), ownJson);
  const override = (row: EffectiveRow) => onOwnChange(JSON.stringify([...own, { name: row.name, value: row.value, unit: row.unit ?? "" }]));
  const restore = (row: EffectiveRow) => onOwnChange(JSON.stringify(own.filter(r => sheetKey(r.name) !== row.key)));
  return (
    <section aria-label="Ficha técnica efetiva" className="min-w-0 space-y-2 rounded-xl border border-[var(--border-subtle)] p-3 text-sm">
      <h3 className="font-medium">Ficha técnica efetiva (herda de {sheet.data.parent.sku})</h3>
      <p className={muted}>{sheet.data.policy}</p>
      {rows.length === 0 ? <p className={muted}>Sem itens na ficha técnica.</p> : null}
      <ol className="grid min-w-0 gap-2">
        {rows.map(row => (
          <li key={row.key} className="grid min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] p-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words">
                <strong>{row.name}</strong>: {row.value}{row.unit ? ` ${row.unit}` : ""}
              </span>
              <span className={`rounded-lg px-2 text-xs ${row.origin === "INHERITED" ? "border border-dashed border-[var(--border-subtle)]" : "border border-[var(--border-subtle)]"}`}>
                {originLabel[row.origin]}
              </span>
            </div>
            {row.inherited ? (
              <p className={`${muted} break-words`}>Herdado: {row.inherited.value}{row.inherited.unit ? ` ${row.inherited.unit}` : ""}</p>
            ) : null}
            {row.origin === "INHERITED" ? (
              <Button type="button" variant="outline" className="justify-self-start" aria-label={`Sobrescrever ${row.name}`} disabled={own.length >= 50} onClick={() => override(row)}>
                Sobrescrever
              </Button>
            ) : row.origin === "OVERRIDDEN" ? (
              <Button type="button" variant="outline" className="justify-self-start" aria-label={`Restaurar ${row.name} herdado`} onClick={() => restore(row)}>
                Restaurar herdado
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      {sheet.data.hiddenParentItems.length ? (
        <p className={`${muted} break-words`}>
          Não exibidos por serem atributos desta variação: {sheet.data.hiddenParentItems.join(", ")}.
        </p>
      ) : null}
    </section>
  );
}
