import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { formatOrganizationDate } from "@/lib/organization-locale";
import { Button } from "@/components/ui/button";
import { AppSelect } from "@/components/app-system";
import { FormModal } from "@/components/app-modal-system";
import type { Product, ProductImportPreview } from "@shared/commerce";
import { Editor, Field, amount, integer, muted, requiredCurrency, text, useCommerceForm } from "./CommercePages";
import { gramsToKgInput, mmToCmInput, parseDimensions, parseKgToGrams } from "./productPhysical";
import { AdvancedProductFields, ContentSection, ProductImageField, productImagePayload, TechnicalSheetSection, contentPayload, sheetPayload, sheetToRows } from "./ProductContentFields";
import { InheritedSheetPanel } from "./InheritedSheetPanel";

const TEMPLATE =
  "sku;nome;tipo;sku_pai;variacao;codigo_barras;estoque_minimo;custo;preco;endereco;categoria;peso_g;comprimento_mm;largura_mm;altura_mm\r\n" +
  "FIO-10;Fio 10mm (exemplo);simples;;;;5;12,50;25,00;A-01-01;;1200;300;300;80\r\n" +
  "LUVA;Luva de proteção (exemplo);pai;;;;;;;;;;;;\r\n" +
  "LUVA-P;Luva P (exemplo);variacao;LUVA;P;;2;3,00;9,90;A-02-01;;80;200;100;20\r\n";

function download(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  link.click();
  URL.revokeObjectURL(url);
}

/** ECOM-02 — importar/exportar produtos por CSV com prévia obrigatória. Nunca importa saldos. */
export function ProductCatalogTools({ onImported }: { onImported: () => void }) {
  const { currency } = useOrganizationLocale();
  const utils = trpc.useUtils();
  const previewMutation = trpc.commerce.previewProductImport.useMutation();
  const apply = trpc.commerce.applyProductImport.useMutation();
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ProductImportPreview | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [exporting, setExporting] = useState(false);
  const keyRef = useRef<string | null>(null);
  const reset = () => {
    setCsv(""); setFileName(""); setPreview(null); setError(""); setResult(""); keyRef.current = null;
  };
  const onFile = async (file: File | undefined) => {
    reset();
    if (!file) return;
    if (file.size > 256 * 1024) return setError("Arquivo maior que 256 KB.");
    const content = await file.text();
    setFileName(file.name);
    setCsv(content);
    try {
      setPreview(await previewMutation.mutateAsync({ csv: content }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível validar o arquivo.");
    }
  };
  const confirm = async () => {
    if (!preview || preview.summary.errors) return;
    keyRef.current ??= crypto.randomUUID();
    setError("");
    try {
      const done = await apply.mutateAsync({
        csv, entryKey: keyRef.current, expectedCurrency: requiredCurrency(currency), previewHash: preview.previewHash,
      });
      setResult(`${done.createdCount} produto(s) criado(s) e ${done.unchangedCount} já existente(s) sem alteração.`);
      setPreview(null);
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "A importação não foi confirmada. Nada foi gravado.");
    }
  };
  const exportAll = async () => {
    setExporting(true);
    try {
      const file = await utils.commerce.exportProducts.fetch();
      download(file.filename, file.csv);
    } finally {
      setExporting(false);
    }
  };
  const busy = previewMutation.isPending || apply.isPending;
  return (
    <>
      <Button variant="outline" onClick={() => { reset(); setOpen(true); }}>
        <Upload className="mr-2 h-4 w-4" />
        Importar CSV
      </Button>
      <Button variant="outline" disabled={exporting} onClick={() => void exportAll()}>
        <Download className="mr-2 h-4 w-4" />
        {exporting ? "Exportando…" : "Exportar CSV"}
      </Button>
      <FormModal
        open={open}
        onOpenChange={next => { if (!busy) setOpen(next); }}
        title="Importar produtos por CSV"
        closeBlocked={busy}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              {result ? "Fechar" : "Cancelar"}
            </Button>
            {!result ? (
              <Button disabled={busy || !preview || preview.summary.errors > 0 || preview.summary.new === 0} onClick={() => void confirm()}>
                {apply.isPending ? "Importando…" : preview ? `Importar ${preview.summary.new} produto(s)` : "Importar"}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="min-w-0 space-y-3 text-sm">
          <p className={muted}>
            A prévia valida todas as linhas antes de gravar. A importação cria somente produtos novos, nunca altera
            existentes e nunca importa saldos de estoque. Se houver qualquer erro, nada é gravado. A coluna categoria
            usa o nome de uma categoria já cadastrada; peso em gramas e medidas em milímetros. Colunas opcionais de
            conteúdo: descricao_curta, descricao, informacoes_complementares, seo_titulo, seo_descricao e ficha_tecnica
            (formato "Nome: valor [unidade] | Nome: valor"). Arquivos antigos, sem essas colunas, continuam válidos.
          </p>
          <Button variant="outline" onClick={() => download("modelo-produtos.csv", "﻿" + TEMPLATE)}>
            Baixar modelo
          </Button>
          <label className="grid gap-2 font-medium">
            Arquivo CSV (até 500 linhas, 256 KB)
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={e => void onFile(e.target.files?.[0])}
              className="min-h-11 w-full min-w-0 rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-2"
            />
          </label>
          {previewMutation.isPending ? <p role="status">Validando {fileName}…</p> : null}
          {error ? <p role="alert" className="text-[var(--danger)]">{error}</p> : null}
          {result ? <p role="status" className="font-medium">{result}</p> : null}
          {preview ? (
            <section aria-label="Prévia da importação" className="space-y-2">
              <p role="status">
                {preview.summary.total} linha(s): {preview.summary.new} nova(s), {preview.summary.unchanged} sem
                alteração, <strong>{preview.summary.errors} com erro</strong>.
              </p>
              {preview.summary.errors ? (
                <ul className="max-h-64 space-y-2 overflow-auto rounded-xl border border-[var(--border-subtle)] p-3">
                  {preview.rows
                    .filter(r => r.status === "ERROR")
                    .map(r => (
                      <li key={r.line} className="break-words">
                        <strong>Linha {r.line}</strong> {r.sku ? `(${r.sku})` : ""}: {r.errors.join(" ")}
                      </li>
                    ))}
                </ul>
              ) : (
                <p className={muted}>Nenhum erro encontrado. Confirme para gravar.</p>
              )}
            </section>
          ) : null}
        </div>
      </FormModal>
    </>
  );
}

/** ECOM-02 — gera as combinações de variações de um produto pai a partir de eixos (ex.: Cor × Tamanho). */
export function GenerateVariantsButton({ product, onSaved }: { product: Product; onSaved: () => void }) {
  const { currency } = useOrganizationLocale();
  const generate = trpc.commerce.generateVariants.useMutation();
  const [summary, setSummary] = useState("");
  const parseValues = (value: string) => value.split(",").map(v => v.trim()).filter(Boolean);
  const form = useCommerceForm(
    { axis1: "Cor", values1: "", axis2: "", values2: "", cost: "0,00", sale: "0,00", min: "0" },
    v => {
      const axes = [
        { name: text(v.axis1, 1, "Nome do primeiro atributo"), values: parseValues(v.values1) },
        ...(v.axis2.trim() ? [{ name: v.axis2.trim(), values: parseValues(v.values2) }] : []),
      ];
      if (axes.some(a => !a.values.length)) throw new Error("Informe os valores de cada atributo, separados por vírgula.");
      const total = axes.reduce((n, a) => n * a.values.length, 1);
      if (total > 100) throw new Error(`Seriam ${total} combinações; o limite é 100.`);
      return {
        parentId: product.id, expectedCurrency: requiredCurrency(currency), axes,
        costCents: amount(v.cost, true), saleCents: amount(v.sale, true), minQuantity: integer(v.min),
      };
    },
    async payload => {
      const r = await generate.mutateAsync(payload);
      setSummary(`${r.created.length} variação(ões) criada(s); ${r.unchanged.length} já existia(m).`);
    },
    onSaved
  );
  const preview = (() => {
    const a = parseValues(form.values.values1).length || 0;
    const b = form.values.axis2.trim() ? parseValues(form.values.values2).length : 1;
    return a * b;
  })();
  return (
    <>
      <Button variant="outline" onClick={() => { setSummary(""); form.start(); }}>
        Gerar variações
      </Button>
      {summary ? <p role="status" className={`${muted} w-full`}>{summary}</p> : null}
      <Editor form={form} title={`Gerar variações · ${product.sku}`} submitLabel="Gerar variações">
        <p className={muted}>
          Cada combinação vira uma variação com SKU próprio ({product.sku}-VALOR…). Combinações já existentes são
          mantidas; se um SKU gerado já existir com outro significado, nada é criado. Estoque começa em zero.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Atributo 1" required value={form.values.axis1} onChange={e => form.edit("axis1", e.target.value)} />
          <Field label="Valores (separados por vírgula)" required value={form.values.values1} onChange={e => form.edit("values1", e.target.value)} />
          <Field label="Atributo 2 (opcional)" value={form.values.axis2} onChange={e => form.edit("axis2", e.target.value)} />
          <Field label="Valores do atributo 2" value={form.values.values2} onChange={e => form.edit("values2", e.target.value)} />
          <Field label="Custo de cada variação" inputMode="decimal" value={form.values.cost} onChange={e => form.edit("cost", e.target.value)} />
          <Field label="Preço de cada variação" inputMode="decimal" value={form.values.sale} onChange={e => form.edit("sale", e.target.value)} />
          <Field label="Estoque mínimo" inputMode="numeric" value={form.values.min} onChange={e => form.edit("min", e.target.value)} />
        </div>
        <p role="status" className="text-sm">{preview} combinação(ões) serão consideradas.</p>
      </Editor>
    </>
  );
}

/** Radix Select rejects an empty value; this sentinel means "no category". */
const NO_CATEGORY = "none";

const centsInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** ECOM-01 — edita dados de cadastro (nunca SKU, tipo ou saldos); a versão aberta protege contra edição simultânea. */
export function EditProductButton({ product, onSaved }: { product: Product & { imagePreviewUrl?: string }; onSaved: () => void }) {
  const update = trpc.commerce.updateProduct.useMutation();
  const parent = product.kind === "PARENT";
  const kit = product.kind === "KIT";
  const raw = product.kind === "RAW_MATERIAL";
  // ECOM-01/11: parent products are never shipped and raw materials never sold — no shipping data.
  const shippable = !parent && !raw;
  const categories = trpc.commerce.productCategories.useQuery(undefined, { staleTime: 30_000 });
  const brands = trpc.commerce.productBrands.useQuery(undefined, { staleTime: 30_000 });
  const brandOptions = [
    { value: NO_CATEGORY, label: "Sem marca" },
    ...(brands.data ?? [])
      .filter(b => b.active || b.id === product.brandId)
      .map(b => ({ value: b.id, label: b.active ? b.name : `${b.name} (inativa)` })),
  ];
  const categoryOptions = [
    { value: NO_CATEGORY, label: "Sem categoria" },
    ...(categories.data ?? [])
      .filter(c => c.active || c.id === product.categoryId)
      .map(c => ({ value: c.id, label: c.active ? c.path ?? c.name : `${c.path ?? c.name} (inativa)` })),
  ];
  const form = useCommerceForm(
    {
      name: "", barcode: "", min: "0", cost: "0,00", sale: "0,00", active: "true", version: "0", location: "",
      imageUrl: "", shortDescription: "", description: "", additionalInfo: "", seoTitle: "", seoDescription: "", sheet: "[]",
      category: NO_CATEGORY, brand: NO_CATEGORY, weight: "", length: "", width: "", height: "",
    },
    v => ({
      id: product.id,
      expectedVersion: Number(v.version),
      ...productImagePayload(v.imageUrl),
      name: text(v.name, 2, "Nome"),
      ...(parent || kit ? {} : { barcode: v.barcode.trim(), costCents: amount(v.cost, true), binLocation: v.location.trim() }),
      ...(parent || kit || raw ? {} : { minQuantity: integer(v.min) }),
      ...(parent || raw ? {} : { saleCents: amount(v.sale, true) }),
      active: v.active === "true",
      categoryId: v.category === NO_CATEGORY ? "" : v.category,
      brandId: v.brand === NO_CATEGORY ? "" : v.brand,
      // ECOM-02: content (empty clears) and technical sheet (empty list clears).
      ...contentPayload({ shortDescription: v.shortDescription, description: v.description, additionalInfo: v.additionalInfo, seoTitle: v.seoTitle, seoDescription: v.seoDescription }),
      technicalSheet: sheetPayload(v.sheet),
      ...(shippable ? { weightGrams: parseKgToGrams(v.weight), ...parseDimensions(v.length, v.width, v.height) } : {}),
    }),
    payload => update.mutateAsync(payload),
    onSaved
  );
  return (
    <>
      <Button
        variant="outline"
        onClick={() =>
          form.start({
            name: product.name,
            barcode: product.barcode ?? "",
            min: String(product.minQuantity),
            cost: centsInput(product.costCents),
            sale: centsInput(product.saleCents),
            active: String(product.active),
            version: String(product.version),
            location: product.binLocation ?? "",
            category: product.categoryId ?? NO_CATEGORY,
            brand: product.brandId ?? NO_CATEGORY,
            imageUrl: product.imageUrl ?? "",
            shortDescription: product.shortDescription ?? "",
            description: product.description ?? "",
            additionalInfo: product.additionalInfo ?? "",
            seoTitle: product.seoTitle ?? "",
            seoDescription: product.seoDescription ?? "",
            sheet: sheetToRows(product.technicalSheet),
            weight: gramsToKgInput(product.weightGrams),
            length: mmToCmInput(product.lengthMm),
            width: mmToCmInput(product.widthMm),
            height: mmToCmInput(product.heightMm),
          })
        }
      >
        Editar
      </Button>
      <Editor form={form} title={`Editar · ${product.sku}`} submitLabel="Salvar alterações">
        <p className={muted}>
          SKU, tipo e saldos não são editados aqui. Se outra pessoa salvar antes, a alteração é recusada sem gravar.
          Produtos inativos ficam fora de novas vendas, compras e reservas, mas continuam no histórico.
        </p>
        <Field label="Nome" required value={form.values.name} onChange={e => form.edit("name", e.target.value)} />
        <div className="grid gap-3 sm:grid-cols-2">
          {!parent && !kit && !raw ? (
            <Field label="Estoque mínimo" inputMode="numeric" value={form.values.min} onChange={e => form.edit("min", e.target.value)} />
          ) : null}
          {!parent && !kit ? (
            <Field label="Custo unitário" inputMode="decimal" value={form.values.cost} onChange={e => form.edit("cost", e.target.value)} />
          ) : null}
          {!parent && !raw ? (
            <Field label="Preço de venda" inputMode="decimal" value={form.values.sale} onChange={e => form.edit("sale", e.target.value)} />
          ) : null}
        </div>
        <label className="grid gap-2 text-sm font-medium">
          Categoria
          <AppSelect
            ariaLabel="Categoria do produto"
            value={form.values.category}
            onValueChange={v => form.edit("category", v)}
            options={categoryOptions}
          />
          {product.kind === "VARIANT" ? (
            <span className={muted}>Sem categoria própria, a variação usa a categoria do produto pai nos relatórios.</span>
          ) : null}
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Marca
          <AppSelect ariaLabel="Marca do produto" value={form.values.brand} onValueChange={v => form.edit("brand", v)} options={brandOptions} />
        </label>
        <label className="grid gap-2 text-sm font-medium">
          Situação
          <AppSelect
            ariaLabel="Situação do produto"
            value={form.values.active}
            onValueChange={v => form.edit("active", v)}
            options={[
              { value: "true", label: "Ativo" },
              { value: "false", label: "Inativo (fora de novas operações)" },
            ]}
          />
        </label>
        <AdvancedProductFields>
          {!parent && !kit ? (
            <>
              <Field label="Código de barras" maxLength={64} value={form.values.barcode} onChange={e => form.edit("barcode", e.target.value)} />
              <Field
                label="Endereço físico (ex.: A-03-02)"
                maxLength={32}
                autoCapitalize="characters"
                value={form.values.location}
                onChange={e => form.edit("location", e.target.value)}
              />
            </>
          ) : null}
          <ProductImageField value={form.values.imageUrl} savedPreview={form.values.imageUrl === product.imageUrl ? product.imagePreviewUrl : undefined} onChange={value => form.edit("imageUrl", value)} />
          <ContentSection
            values={{ shortDescription: form.values.shortDescription, description: form.values.description, additionalInfo: form.values.additionalInfo, seoTitle: form.values.seoTitle, seoDescription: form.values.seoDescription }}
            onChange={(key, value) => form.edit(key, value)}
          />
          {product.kind === "VARIANT" ? (
            <InheritedSheetPanel productId={product.id} ownJson={form.values.sheet} onOwnChange={json => form.edit("sheet", json)} />
          ) : null}
          <TechnicalSheetSection
            json={form.values.sheet}
            onChange={json => form.edit("sheet", json)}
            variationNote={product.kind === "VARIANT" ? "Aqui ficam só os itens próprios desta variação (sobrescritas e itens extras); os herdados do pai aparecem na ficha efetiva acima. Os atributos desta variação (ex.: cor, tamanho) já são exibidos à parte e não podem ser repetidos aqui." : undefined}
          />
          {shippable ? (
            <details className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
            <summary className="cursor-pointer text-sm font-medium">Embalagem para envio</summary>
            <fieldset className="mt-3 grid min-w-0 gap-3">
              <legend className="sr-only">Embalagem para envio</legend>
              <p className={muted}>
                Peso bruto e medidas da embalagem pronta, usados na estimativa de pacote da separação.
                {kit ? " Em branco, o kit usa os dados dos componentes." : ""}
              </p>
              <Field label="Peso (kg)" inputMode="decimal" placeholder="Ex.: 1,250" value={form.values.weight} onChange={e => form.edit("weight", e.target.value)} />
              <div className="grid min-w-0 gap-3 sm:grid-cols-3">
                <Field label="Comprimento (cm)" inputMode="decimal" value={form.values.length} onChange={e => form.edit("length", e.target.value)} />
                <Field label="Largura (cm)" inputMode="decimal" value={form.values.width} onChange={e => form.edit("width", e.target.value)} />
                <Field label="Altura (cm)" inputMode="decimal" value={form.values.height} onChange={e => form.edit("height", e.target.value)} />
              </div>
            </fieldset>
            </details>
          ) : null}
          {!parent && !raw ? <PriceHistoryPanel product={product} /> : null}
        </AdvancedProductFields>
      </Editor>
    </>
  );
}

/** ECOM-06 — histórico de custo com vigência (somente leitura). Vendas mantêm o custo da época. */
export function CostHistoryButton({ product }: { product: Product }) {
  const { timezone } = useOrganizationLocale();
  const [open, setOpen] = useState(false);
  const history = trpc.commerce.costHistory.useQuery({ productId: product.id }, { enabled: open, retry: false });
  const money = (cents: number | null) =>
    cents === null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: product.currency }).format(cents / 100);
  if (product.kind === "PARENT" || product.kind === "KIT") return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Custos
      </Button>
      <FormModal
        open={open}
        onOpenChange={setOpen}
        title={`Histórico de custo · ${product.sku}`}
        footer={
          <Button variant="outline" onClick={() => setOpen(false)}>
            Fechar
          </Button>
        }
      >
        <div className="min-w-0 space-y-3 text-sm">
          <p className={muted}>
            Cada revisão vale a partir da data indicada. Vendas registradas guardam o custo da época, então a margem
            histórica não muda quando o custo é atualizado.
          </p>
          {history.isLoading ? <p role="status">Carregando…</p> : null}
          {history.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível consultar o histórico.</p> : null}
          {history.data ? (
            <ol className="space-y-2" aria-label="Revisões de custo, da mais recente para a mais antiga">
              {history.data.revisions.map(r => (
                <li key={r.id} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
                  <div className="flex min-w-0 flex-wrap justify-between gap-2">
                    <strong className="tabular-nums">
                      {r.previousCostCents === null ? money(r.costCents) : `${money(r.previousCostCents)} → ${money(r.costCents)}`}
                    </strong>
                    <span className={muted}>
                      {formatOrganizationDate(r.effectiveAt, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" })}
                    </span>
                  </div>
                  <p className={muted}>
                    {r.sourceLabel}
                    {r.supplierName ? ` · ${r.supplierName}` : ""}
                    {r.reason && r.source !== "BASELINE" ? ` · ${r.reason}` : ""}
                  </p>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </FormModal>
    </>
  );
}

/**
 * ECOM-03 — composição e custo do kit: quantidade × custo unitário de cada componente (autoridade de custos),
 * total e margem. Custo desconhecido aparece como "—" e marca o total como incompleto; zero informado é R$ 0,00.
 */
export function KitCostButton({ product }: { product: Product }) {
  const [open, setOpen] = useState(false);
  const cost = trpc.commerce.kitCost.useQuery({ kitId: product.id }, { enabled: open, retry: false });
  const money = (cents: number | null) =>
    cents === null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: product.currency }).format(cents / 100);
  if (product.kind !== "KIT") return null;
  const data = cost.data;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Composição e custo
      </Button>
      <FormModal
        open={open}
        onOpenChange={setOpen}
        title={`Composição e custo · ${product.sku}`}
        footer={
          <Button variant="outline" onClick={() => setOpen(false)}>
            Fechar
          </Button>
        }
      >
        <div className="min-w-0 space-y-3 text-sm">
          <p className={muted}>
            Custo do kit = soma de quantidade × custo unitário de cada componente, com o custo vigente de cada um.
            Vendas registradas guardam o custo do kit na data da venda.
          </p>
          {cost.isLoading ? <p role="status">Carregando…</p> : null}
          {cost.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível calcular o custo do kit.</p> : null}
          {data ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[320px] text-sm">
                  <caption className="sr-only">Componentes do kit com custo individual</caption>
                  <thead>
                    <tr className="text-left text-xs text-[var(--text-secondary)]">
                      <th className="py-1 pr-2 font-medium">Componente</th>
                      <th className="py-1 pr-2 text-right font-medium">Qtd.</th>
                      <th className="py-1 pr-2 text-right font-medium">Custo un.</th>
                      <th className="py-1 text-right font-medium">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.components.map(c => (
                      <tr key={c.componentId} className="border-t border-[var(--border-subtle)]">
                        <td className="py-1.5 pr-2 break-words">
                          <span className="font-mono text-xs">{c.sku}</span> · {c.name}
                        </td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">{c.quantity}</td>
                        <td className="py-1.5 pr-2 text-right tabular-nums">{money(c.unitCostCents)}</td>
                        <td className="py-1.5 text-right tabular-nums">{money(c.lineCostCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-[var(--border-subtle)] font-medium">
                      <td className="py-1.5 pr-2" colSpan={3}>
                        Custo total{data.complete ? "" : " (incompleto)"}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">{money(data.totalCents)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {data.complete ? (
                <p>
                  Preço {money(data.kit.saleCents)} · margem bruta <strong>{money(data.marginCents)}</strong>
                </p>
              ) : (
                <p role="note" className="break-words">
                  Custo incompleto: {data.unknownComponents.join(", ")} sem custo informado. O total mostra só a parte
                  conhecida e a margem não é calculada. Informe o custo do componente em Estoque → Editar ou por um
                  recebimento de compra.
                </p>
              )}
            </>
          ) : null}
        </div>
      </FormModal>
    </>
  );
}

/**
 * ECOM-06 — histórico de preço de venda dentro da edição do produto. Carrega só quando aberto; a consulta por
 * data respeita o início do histórico (antes dele, "sem registro", nunca um preço inventado).
 */
export function PriceHistoryPanel({ product }: { product: Product }) {
  const { timezone } = useOrganizationLocale();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T23:59:59`).toISOString() : undefined;
  const history = trpc.commerce.priceHistory.useQuery({ productId: product.id, at }, { enabled: open, retry: false });
  const money = (cents: number | null) =>
    cents === null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: product.currency }).format(cents / 100);
  const when = (iso: string) => formatOrganizationDate(iso, timezone, "data indisponível", { dateStyle: "short", timeStyle: "short" });
  if (product.kind === "PARENT" || product.kind === "RAW_MATERIAL") return null;
  const data = history.data;
  return (
    <details className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3 text-sm" onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer font-medium">Histórico de preços</summary>
      <div className="mt-3 min-w-0 space-y-3">
        <p className={muted}>
          Cada preço vale a partir do momento em que foi salvo (sem datas retroativas). Vendas registradas guardam o
          preço praticado, então alterar o preço não muda pedidos anteriores.
        </p>
        <label className="grid gap-2 font-medium">
          Preço vigente em uma data
          <input
            type="date"
            value={day}
            onChange={e => setDay(e.target.value)}
            className="min-h-11 w-full min-w-0 rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] px-3"
          />
        </label>
        {history.isLoading ? <p role="status">Carregando…</p> : null}
        {history.isError ? <p role="alert" className="text-[var(--danger)]">Não foi possível consultar o histórico.</p> : null}
        {data?.priceAt ? (
          <p role="status">
            Em {day.split("-").reverse().join("/")}:{" "}
            <strong>
              {data.priceAt.priceCents === null
                ? `sem registro (o histórico começa em ${data.historyStartsAt ? when(data.historyStartsAt) : "—"})`
                : money(data.priceAt.priceCents)}
            </strong>
          </p>
        ) : null}
        {data ? (
          <ol className="space-y-2" aria-label="Revisões de preço, da mais recente para a mais antiga">
            {data.revisions.map(r => (
              <li key={r.id} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
                <div className="flex min-w-0 flex-wrap justify-between gap-2">
                  <strong className="tabular-nums">
                    {r.previousPriceCents === null ? money(r.priceCents) : `${money(r.previousPriceCents)} → ${money(r.priceCents)}`}
                  </strong>
                  <span className={muted}>{when(r.effectiveAt)}</span>
                </div>
                <p className={muted}>
                  {r.sourceLabel}
                  {r.reason && r.source !== "BASELINE" && r.reason !== r.sourceLabel ? ` · ${r.reason}` : ""}
                  {r.actorUserId ? "" : r.source === "BASELINE" ? "" : " · responsável não registrado"}
                </p>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </details>
  );
}

