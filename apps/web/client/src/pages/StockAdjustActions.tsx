import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { AppSelect } from "@/components/app-system";
import type { Product } from "@shared/commerce";
import {
  Editor,
  Field,
  integer,
  materialQuantity,
  materialUnitLabels,
  muted,
  stockQuantity,
  text,
  useCommerceForm,
} from "./CommercePages";

const damageKinds = [
  { value: "MARK_DAMAGED", label: "Marcar unidades livres como avariadas" },
  { value: "RESTORE", label: "Recuperar avariadas para venda" },
  { value: "WRITE_OFF", label: "Dar baixa (descarte) de avariadas" },
] as const;

/**
 * ECOM-04 — contagem e avariados de um produto. Os saldos exibidos ao abrir o formulário são enviados
 * como "esperados": se o estoque mudar antes de salvar, a API recusa e nada é gravado.
 */
export function StockAdjustActions({ product, onSaved }: { product: Product; onSaved: () => void }) {
  const count = trpc.commerce.countStock.useMutation();
  const damage = trpc.commerce.adjustDamagedStock.useMutation();
  const unit = product.rawMaterialUnit ?? undefined;
  const parse = (value: string, min = 0) => (unit ? materialQuantity(value, min) : integer(value, min));
  const show = (value: number) => `${stockQuantity(value, unit)}${unit ? ` ${materialUnitLabels[unit]}` : ""}`;
  const countForm = useCommerceForm(
    { expectedSellable: "0", expectedDamaged: "0", sellable: "", damaged: "", reason: "" },
    v => {
      const countedSellable = parse(v.sellable);
      if (countedSellable < product.reservedQuantity)
        throw new Error(`Há ${show(product.reservedQuantity)} reservado(s). A contagem vendável não pode ficar abaixo disso.`);
      return {
        reason: text(v.reason, 3, "Motivo"),
        lines: [
          {
            productId: product.id,
            expectedSellable: Number(v.expectedSellable),
            countedSellable,
            ...(v.damaged.trim()
              ? { expectedDamaged: Number(v.expectedDamaged), countedDamaged: parse(v.damaged) }
              : {}),
          },
        ],
      };
    },
    (payload, entryKey) => count.mutateAsync({ ...payload, entryKey }),
    onSaved
  );
  const damageForm = useCommerceForm(
    { kind: "MARK_DAMAGED", quantity: "", reason: "" },
    v => ({
      kind: v.kind as (typeof damageKinds)[number]["value"],
      productId: product.id,
      quantity: parse(v.quantity, 1),
      reason: text(v.reason, 3, "Motivo"),
    }),
    (payload, entryKey) => damage.mutateAsync({ ...payload, entryKey }),
    onSaved
  );
  const free = product.onHand - product.reservedQuantity;
  return (
    <>
      <Button
        variant="outline"
        onClick={() =>
          countForm.start({
            expectedSellable: String(product.onHand),
            expectedDamaged: String(product.damagedQuantity),
            sellable: stockQuantity(product.onHand, unit),
            damaged: "",
            reason: "",
          })
        }
      >
        Contar
      </Button>
      <Button variant="outline" onClick={() => damageForm.start()}>
        Avariados
      </Button>
      <Editor form={countForm} title={`Contagem · ${product.sku}`} submitLabel="Registrar contagem">
        <p className={muted}>
          Saldo vendável no sistema: {show(product.onHand)} ({show(product.reservedQuantity)} reservado). Avariado:{" "}
          {show(product.damagedQuantity)}. Se o estoque mudar antes de salvar, a contagem é recusada sem alterar nada.
        </p>
        <Field
          label="Quantidade vendável contada"
          inputMode={unit ? "decimal" : "numeric"}
          required
          value={countForm.values.sellable}
          onChange={e => countForm.edit("sellable", e.target.value)}
        />
        <Field
          label="Quantidade avariada contada (opcional)"
          inputMode={unit ? "decimal" : "numeric"}
          value={countForm.values.damaged}
          onChange={e => countForm.edit("damaged", e.target.value)}
        />
        <Field
          label="Motivo"
          required
          minLength={3}
          maxLength={500}
          value={countForm.values.reason}
          onChange={e => countForm.edit("reason", e.target.value)}
        />
      </Editor>
      <Editor form={damageForm} title={`Avariados · ${product.sku}`} submitLabel="Registrar">
        <p className={muted}>
          Livres para venda: {show(Math.max(0, free))} · Avariados: {show(product.damagedQuantity)}. Unidades reservadas
          não podem ser marcadas como avariadas; avariados nunca entram em reservas ou vendas.
        </p>
        <label className="grid gap-2 text-sm">
          Operação
          <AppSelect
            ariaLabel="Operação de avariados"
            value={damageForm.values.kind}
            onValueChange={v => damageForm.edit("kind", v)}
            options={damageKinds.map(k => ({ value: k.value, label: k.label }))}
          />
        </label>
        <Field
          label="Quantidade"
          inputMode={unit ? "decimal" : "numeric"}
          required
          value={damageForm.values.quantity}
          onChange={e => damageForm.edit("quantity", e.target.value)}
        />
        <Field
          label="Motivo"
          required
          minLength={3}
          maxLength={500}
          value={damageForm.values.reason}
          onChange={e => damageForm.edit("reason", e.target.value)}
        />
      </Editor>
    </>
  );
}
