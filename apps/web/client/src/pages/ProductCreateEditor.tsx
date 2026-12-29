import { AppSelect } from "@/components/app-system";
import { Button } from "@/components/ui/button";
import { useOrganizationLocale } from "@/contexts/OrganizationLocaleContext";
import { transientReadOptions } from "@/lib/read-query-retry";
import { trpc } from "@/lib/trpc";
import { rawMaterialUnit, type Product } from "@shared/commerce";
import { Editor, Field, amount, integer, materialQuantity, materialUnitLabels, muted, requiredCurrency, text, useCommerceForm } from "./CommercePages";
import { AdvancedProductFields, ContentSection, ProductImageField, productImagePayload, TechnicalSheetSection, contentPayload, sheetPayload } from "./ProductContentFields";
import { parseDimensions, parseKgToGrams } from "./productPhysical";

const productDefaults = {
  kind: "SIMPLE",
  parentSku: "",
  rawMaterialUnit: "KG",
  sku: "",
  name: "",
  barcode: "",
  variant: "",
  min: "0",
  cost: "0,00",
  sale: "0,00",
  // ECOM-01/11: "none" is the AppSelect sentinel (Radix rejects an empty value).
  category: "none",
  brand: "none",
  weight: "",
  length: "",
  width: "",
  height: "",
  // ECOM-02: optional content and technical sheet.
  imageUrl: "",
  shortDescription: "",
  description: "",
  additionalInfo: "",
  seoTitle: "",
  seoDescription: "",
  sheet: "[]",
  components: JSON.stringify([{ sku: "", quantity: "1" }]),
};

/** Cadastro de produto simples, produto pai, variação, kit e matéria-prima. */
export function useProductCreateForm(onSaved: () => void) {
  const { currency } = useOrganizationLocale();
  const create = trpc.commerce.createProduct.useMutation();
  const createKit = trpc.commerce.createKit.useMutation();
  const productForm = useCommerceForm(
    productDefaults,
    v => {
      const image = productImagePayload(v.imageUrl);
      if (v.kind === "KIT") {
        const rows: { sku: string; quantity: string }[] = JSON.parse(v.components);
        return {
          expectedCurrency: requiredCurrency(currency),
          sku: v.sku.trim().toUpperCase(),
          name: text(v.name, 2, "Nome do kit"),
          kind: undefined,
          ...image,
          saleCents: amount(v.sale, true),
          components: rows.map(row => ({
            sku: text(row.sku, 1, "SKU do componente").toUpperCase(),
            quantity: integer(row.quantity, 1),
          })),
        };
      }
      const kind = v.kind === "PARENT" || v.kind === "VARIANT" || v.kind === "RAW_MATERIAL" ? v.kind : "SIMPLE";
      return {
        kind: kind as Exclude<Product["kind"], "KIT">,
        expectedCurrency: requiredCurrency(currency),
        sku: v.sku.trim().toUpperCase(),
        name: text(v.name, 2, "Nome do produto"),
        ...image,
        parentSku: kind === "VARIANT" ? v.parentSku.trim().toUpperCase() : undefined,
        barcode: kind === "PARENT" ? undefined : v.barcode.trim() || undefined,
        variant: kind === "VARIANT" ? text(v.variant, 1, "Variação") : undefined,
        rawMaterialUnit: kind === "RAW_MATERIAL" ? rawMaterialUnit.parse(v.rawMaterialUnit) : undefined,
        minQuantity: kind === "PARENT" ? 0 : kind === "RAW_MATERIAL" ? materialQuantity(v.min) : integer(v.min),
        costCents: kind === "PARENT" ? 0 : amount(v.cost, true),
        saleCents: kind === "PARENT" || kind === "RAW_MATERIAL" ? 0 : amount(v.sale, true),
        categoryId: v.category === "none" ? undefined : v.category,
        brandId: v.brand === "none" ? undefined : v.brand,
        ...(() => {
          const content = contentPayload({ shortDescription: v.shortDescription, description: v.description, additionalInfo: v.additionalInfo, seoTitle: v.seoTitle, seoDescription: v.seoDescription });
          const sheet = sheetPayload(v.sheet);
          return {
            ...Object.fromEntries(Object.entries(content).filter(([, value]) => value)),
            ...(sheet ? { technicalSheet: sheet } : {}),
          };
        })(),
        // Parent products are never shipped and raw materials never sold: no packaging data.
        ...(kind === "PARENT" || kind === "RAW_MATERIAL"
          ? {}
          : (() => {
              const dims = parseDimensions(v.length, v.width, v.height);
              return {
                weightGrams: parseKgToGrams(v.weight) ?? undefined,
                lengthMm: dims.lengthMm ?? undefined,
                widthMm: dims.widthMm ?? undefined,
                heightMm: dims.heightMm ?? undefined,
              };
            })()),
      };
    },
    payload => payload.kind === undefined ? createKit.mutateAsync(payload) : create.mutateAsync(payload),
    onSaved
  );
  return {
    open: productForm.open,
    start: (values: Partial<typeof productDefaults> = {}) => productForm.start({ ...productDefaults, ...values }),
    form: productForm,
  };
}

export function ProductCreateEditor({ form: productForm }: { form: ReturnType<typeof useProductCreateForm>["form"] }) {
  const { currency } = useOrganizationLocale();
  const categories = trpc.commerce.productCategories.useQuery(undefined, { ...transientReadOptions, enabled: productForm.open });
  const brands = trpc.commerce.productBrands.useQuery(undefined, { ...transientReadOptions, enabled: productForm.open });
  const kitComponents: { sku: string; quantity: string }[] = JSON.parse(productForm.values.components);
  const materialForm = productForm.values.kind === "RAW_MATERIAL";
  const formUnit = materialUnitLabels[rawMaterialUnit.parse(productForm.values.rawMaterialUnit)];
  return (
    <Editor
      form={productForm}
      title="Novo produto"
      submitLabel="Cadastrar produto"
    >
      <AppSelect
        ariaLabel="Tipo de produto"
        value={productForm.values.kind}
        onValueChange={value => productForm.edit("kind", value)}
        options={[
          { value: "SIMPLE", label: "Produto simples" },
          { value: "PARENT", label: "Produto pai com variações" },
          { value: "VARIANT", label: "Variação de um produto pai" },
          { value: "KIT", label: "Kit de produtos simples" },
          { value: "RAW_MATERIAL", label: "Matéria-prima" },
        ]}
      />
      {productForm.values.kind === "VARIANT" && (
        <Field
          label="SKU do produto pai"
          required
          pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}"
          maxLength={64}
          value={productForm.values.parentSku}
          onChange={e => productForm.edit("parentSku", e.target.value)}
        />
      )}
      <Field
        label={productForm.values.kind === "PARENT" ? "SKU de referência" : "SKU"}
        required
        pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,63}"
        maxLength={64}
        value={productForm.values.sku}
        onChange={e => productForm.edit("sku", e.target.value)}
      />
      <Field
        label="Nome do produto"
        required
        minLength={2}
        maxLength={180}
        value={productForm.values.name}
        onChange={e => productForm.edit("name", e.target.value)}
      />
      {productForm.values.kind === "KIT" ? (
        <>
          <Field label={`Preço de venda (${currency ?? "moeda da empresa"})`}
            required inputMode="decimal" value={productForm.values.sale}
            onChange={e => productForm.edit("sale", e.target.value)}
          />
          <fieldset className="grid gap-3">
            <legend className="text-sm font-medium">Composição do kit</legend>
            {kitComponents.map((row, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-2">
                <Field label={`SKU do componente ${index + 1}`} required maxLength={64}
                  value={row.sku} onChange={e => productForm.edit("components", JSON.stringify(
                    kitComponents.map((component, position) => position === index
                      ? { ...component, sku: e.target.value } : component)
                  ))}
                />
                <Field label={`Quantidade do componente ${index + 1}`} required inputMode="numeric"
                  value={row.quantity} onChange={e => productForm.edit("components", JSON.stringify(
                    kitComponents.map((component, position) => position === index
                      ? { ...component, quantity: e.target.value } : component)
                  ))}
                />
                {kitComponents.length > 1 && (
                  <Button type="button" variant="outline" className="justify-self-start"
                    onClick={() => productForm.edit("components", JSON.stringify(
                      kitComponents.filter((_, position) => position !== index)
                    ))}
                  >
                    Remover componente {index + 1}
                  </Button>
                )}
              </div>
            ))}
            <Button type="button" variant="outline" className="justify-self-start" disabled={kitComponents.length >= 30}
              onClick={() => productForm.edit("components", JSON.stringify([...kitComponents, { sku: "", quantity: "1" }]))}
            >
              Adicionar componente
            </Button>
          </fieldset>
        </>
      ) : productForm.values.kind === "PARENT" ? (
        <p className={muted}>Cada variação terá seu próprio SKU e saldo.</p>
      ) : (
        <>
          {productForm.values.kind === "VARIANT" && (
            <Field
              label="Variação, como modelo, cor ou voltagem"
              required
              maxLength={100}
              value={productForm.values.variant}
              onChange={e => productForm.edit("variant", e.target.value)}
            />
          )}
          {materialForm && (
            <AppSelect
              ariaLabel="Unidade de medida"
              value={productForm.values.rawMaterialUnit}
              onValueChange={value => productForm.edit("rawMaterialUnit", value)}
              options={[
                { value: "KG", label: "Quilograma (kg)" },
                { value: "L", label: "Litro (L)" },
                { value: "M", label: "Metro (m)" },
              ]}
            />
          )}
          <Field
            label={materialForm ? `Estoque mínimo (${formUnit})` : "Estoque mínimo (unidades inteiras)"}
            required
            inputMode={materialForm ? "decimal" : "numeric"}
            value={productForm.values.min}
            onChange={e => productForm.edit("min", e.target.value)}
          />
          <Field
            label={`${materialForm ? `Custo por ${formUnit}` : "Custo unitário"} (${currency ?? "moeda da empresa"})`}
            required
            inputMode="decimal"
            value={productForm.values.cost}
            onChange={e => productForm.edit("cost", e.target.value)}
          />
          {!materialForm && (
          <Field
            label={`Preço de venda (${currency ?? "moeda da empresa"})`}
            required
            inputMode="decimal"
            value={productForm.values.sale}
            onChange={e => productForm.edit("sale", e.target.value)}
          />
          )}
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            Categoria (opcional)
            <AppSelect
              ariaLabel="Categoria do novo produto"
              value={productForm.values.category}
              onValueChange={v => productForm.edit("category", v)}
              options={[{ value: "none", label: "Sem categoria" }, ...(categories.data ?? []).filter(c => c.active).map(c => ({ value: c.id, label: c.path ?? c.name }))]}
            />
          </label>
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            Marca (opcional)
            <AppSelect
              ariaLabel="Marca do novo produto"
              value={productForm.values.brand}
              onValueChange={v => productForm.edit("brand", v)}
              options={[{ value: "none", label: "Sem marca" }, ...(brands.data ?? []).filter(b => b.active).map(b => ({ value: b.id, label: b.name }))]}
            />
          </label>
          <p className={muted}>
            O produto inicia sem saldo. Use Entrada para registrar a quantidade
            recebida.
          </p>
        </>
      )}
      <AdvancedProductFields>
        <ProductImageField value={productForm.values.imageUrl} onChange={value => productForm.edit("imageUrl", value)} />
        {productForm.values.kind !== "PARENT" && productForm.values.kind !== "KIT" ? (
          <>
            <Field
              label="Código de barras (opcional)"
              maxLength={64}
              value={productForm.values.barcode}
              onChange={e => productForm.edit("barcode", e.target.value)}
            />
            {!materialForm ? (
              <fieldset className="grid min-w-0 gap-3">
                <legend className="text-sm font-medium">Embalagem para envio (opcional)</legend>
                <Field label="Peso (kg)" inputMode="decimal" placeholder="Ex.: 1,250" value={productForm.values.weight} onChange={e => productForm.edit("weight", e.target.value)} />
                <div className="grid min-w-0 gap-3 sm:grid-cols-3">
                  <Field label="Comprimento (cm)" inputMode="decimal" value={productForm.values.length} onChange={e => productForm.edit("length", e.target.value)} />
                  <Field label="Largura (cm)" inputMode="decimal" value={productForm.values.width} onChange={e => productForm.edit("width", e.target.value)} />
                  <Field label="Altura (cm)" inputMode="decimal" value={productForm.values.height} onChange={e => productForm.edit("height", e.target.value)} />
                </div>
              </fieldset>
            ) : null}
            <ContentSection
              values={{ shortDescription: productForm.values.shortDescription, description: productForm.values.description, additionalInfo: productForm.values.additionalInfo, seoTitle: productForm.values.seoTitle, seoDescription: productForm.values.seoDescription }}
              onChange={(key, value) => productForm.edit(key, value)}
            />
            <TechnicalSheetSection json={productForm.values.sheet} onChange={json => productForm.edit("sheet", json)} />
          </>
        ) : null}
      </AdvancedProductFields>
    </Editor>
  );
}
