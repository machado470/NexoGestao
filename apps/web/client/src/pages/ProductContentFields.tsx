import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { catalogPhotoReference, MAX_CATALOG_PHOTO_BYTES, productImageUrl, type TechnicalSheet } from "@shared/commerce";

export function AdvancedProductFields({ children }: { children: ReactNode }) {
  return (
    <details
      className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3"
      onInvalidCapture={event => { event.currentTarget.open = true; }}
    >
      <summary className="-my-2 cursor-pointer py-2 text-sm font-medium">Avançado</summary>
      <div className="mt-3 grid min-w-0 gap-3">{children}</div>
    </details>
  );
}

function imageUrlPayload(value: string) {
  if (!value.trim()) return null;
  const result = productImageUrl.safeParse(value);
  if (!result.success) throw new Error("Informe um link HTTPS de até 2048 caracteres para a imagem, sem credenciais.");
  return result.data;
}

export function productImagePayload(value: string) {
  return value.startsWith("data:") ? { photo: value } : { imageUrl: imageUrlPayload(value) };
}

export function ProductImageField({
  value, onChange, savedPreview,
}: { value: string; onChange: (value: string) => void; savedPreview?: string }) {
  const enabled = trpc.commerce.catalogPhotoEnabled.useQuery(undefined, { staleTime: 60_000 });
  const inputVersion = useRef(0);
  const readingInput = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState("");
  const photo = value.startsWith("data:") || catalogPhotoReference(value);
  const preview = value.startsWith("data:") ? value : photo ? savedPreview : productImageUrl.safeParse(value).data;
  const update = (next: string) => {
    inputVersion.current++;
    readingInput.current?.setCustomValidity("");
    onChange(next);
    setError("");
  };
  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    readingInput.current?.setCustomValidity("");
    const version = ++inputVersion.current;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > MAX_CATALOG_PHOTO_BYTES || !file.size) {
      setError("Escolha uma foto JPEG, PNG ou WebP de até 5 MB.");
      return;
    }

    readingInput.current = input;
    input.setCustomValidity("Aguarde a leitura da foto.");
    setError("");
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      if (version === inputVersion.current) update(data);
    } catch {
      if (version === inputVersion.current) setError("Não foi possível ler a foto.");
    } finally {
      if (version === inputVersion.current) input.setCustomValidity("");
    }
  };

  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="text-sm font-medium">Imagem principal (opcional)</legend>
      {preview ? <img src={preview} alt="Prévia da imagem" referrerPolicy="no-referrer" className="h-24 w-24 rounded-lg object-contain" /> : null}
      {enabled.isPending ? (
        <p role="status" className={muted}>Verificando o envio de fotos…</p>
      ) : enabled.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className={muted}>Não foi possível verificar o envio de fotos.</p>
          <Button type="button" variant="outline" size="sm" disabled={enabled.isFetching} onClick={() => void enabled.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : enabled.data === false ? (
        <p className={muted}>O envio de arquivos está indisponível neste ambiente.</p>
      ) : null}
      {enabled.data ? (
        <>
          <label className="grid min-w-0 gap-1 text-sm">
            Escolher foto
            <Input type="file" accept="image/jpeg,image/png,image/webp" onChange={pick} />
          </label>
          <label className="grid min-w-0 gap-1 text-sm sm:hidden">
            Tirar foto
            <Input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={pick} />
          </label>
        </>
      ) : null}
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      {photo ? (
        <Button type="button" variant="outline" className="justify-self-start" onClick={() => update("")}>Remover foto</Button>
      ) : (
        <label className="grid min-w-0 gap-1 text-sm">
          Link HTTPS
          <Input type="url" maxLength={2048} value={value} onChange={event => update(event.target.value)} placeholder="https://" />
        </label>
      )}
    </fieldset>
  );
}

const muted = "text-sm text-[var(--text-muted)]";
const area = "min-h-20 w-full min-w-0 rounded-xl border border-[var(--field-border)] bg-[var(--field-bg)] p-2";

export type SheetRow = { name: string; value: string; unit: string };
export const CONTENT_LIMITS = { shortDescription: 280, description: 5000, additionalInfo: 2000, seoTitle: 70, seoDescription: 160 } as const;

/** Same rule as the API: plain text only (no markup or script URLs). */
export function unsafeText(value: string) {
  return /<\s*[a-z!/?]/i.test(value) || /javascript\s*:/i.test(value);
}

/** Form value (JSON string of rows) → API payload: blank rows dropped, empty list → null. Throws in Portuguese. */
export function sheetPayload(json: string) {
  const rows = (JSON.parse(json || "[]") as SheetRow[]).filter(r => r.name.trim() || r.value.trim() || r.unit.trim());
  if (rows.length > 50) throw new Error("A ficha técnica admite até 50 itens.");
  const seen = new Set<string>();
  const items = rows.map((r, i) => {
    const name = r.name.trim();
    const value = r.value.trim();
    if (!name || !value) throw new Error(`Ficha técnica, item ${i + 1}: informe nome e valor.`);
    if (/[|[\]:]/.test(name) || /[|[\]]/.test(value) || /[|[\]:]/.test(r.unit)) throw new Error(`Ficha técnica, item ${i + 1}: não use | [ ] (nem ":" no nome).`);
    if (unsafeText(name) || unsafeText(value) || unsafeText(r.unit)) throw new Error(`Ficha técnica, item ${i + 1}: use apenas texto simples.`);
    const key = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
    if (seen.has(key)) throw new Error(`Ficha técnica: "${name}" repetido.`);
    seen.add(key);
    return r.unit.trim() ? { name, value, unit: r.unit.trim() } : { name, value };
  });
  return items.length ? items : null;
}

/** Validates the plain-text content fields for the form; returns the payload (empty string clears). */
export function contentPayload(values: Record<keyof typeof CONTENT_LIMITS, string>) {
  const labels = {
    shortDescription: "Descrição curta", description: "Descrição completa", additionalInfo: "Informações complementares",
    seoTitle: "Título SEO", seoDescription: "Descrição SEO",
  } as const;
  for (const key of Object.keys(CONTENT_LIMITS) as Array<keyof typeof CONTENT_LIMITS>) {
    const v = values[key].trim();
    if (v.length > CONTENT_LIMITS[key]) throw new Error(`${labels[key]}: até ${CONTENT_LIMITS[key]} caracteres.`);
    if (unsafeText(v)) throw new Error(`${labels[key]}: use apenas texto simples, sem HTML.`);
  }
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()])) as Record<keyof typeof CONTENT_LIMITS, string>;
}

function Counter({ value, max }: { value: string; max: number }) {
  return <span className={`text-xs ${value.length > max ? "text-[var(--danger)]" : "text-[var(--text-muted)]"}`}>{value.length}/{max}</span>;
}

/** ECOM-02 — conteúdo comercial (texto simples) em uma seção recolhível. */
export function ContentSection({
  values,
  onChange,
}: {
  values: Record<keyof typeof CONTENT_LIMITS, string>;
  onChange: (key: keyof typeof CONTENT_LIMITS, value: string) => void;
}) {
  const field = (key: keyof typeof CONTENT_LIMITS, label: string, multiline = false) => (
    <label className="grid min-w-0 gap-1 text-sm font-medium">
      <span className="flex justify-between gap-2">{label}<Counter value={values[key]} max={CONTENT_LIMITS[key]} /></span>
      {multiline ? (
        <textarea className={area} value={values[key]} onChange={e => onChange(key, e.target.value)} />
      ) : (
        <Input value={values[key]} onChange={e => onChange(key, e.target.value)} />
      )}
    </label>
  );
  return (
    <details className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
      <summary className="-my-2 cursor-pointer py-2 text-sm font-medium">Conteúdo comercial</summary>
      <div className="mt-3 grid min-w-0 gap-3">
        <p className={muted}>Somente texto simples: marcação HTML e scripts são recusados.</p>
        {field("shortDescription", "Descrição curta")}
        {field("description", "Descrição completa", true)}
        {field("additionalInfo", "Informações complementares", true)}
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {field("seoTitle", "Título SEO (opcional)")}
          {field("seoDescription", "Descrição SEO (opcional)")}
        </div>
      </div>
    </details>
  );
}

/** ECOM-02 — ficha técnica ordenável (nome, valor e unidade), separada dos atributos de variação. */
export function TechnicalSheetSection({ json, onChange, variationNote }: { json: string; onChange: (json: string) => void; variationNote?: string }) {
  const rows = JSON.parse(json || "[]") as SheetRow[];
  const set = (next: SheetRow[]) => onChange(JSON.stringify(next));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    set(next);
  };
  return (
    <details className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
      <summary className="-my-2 cursor-pointer py-2 text-sm font-medium">Ficha técnica ({rows.length})</summary>
      <div className="mt-3 grid min-w-0 gap-3">
        <p className={muted}>
          Características do produto, na ordem exibida. {variationNote ?? "Atributos que geram variações (como cor ou tamanho) ficam nas variações, não aqui."}
        </p>
        <ol className="grid min-w-0 gap-2" aria-label="Itens da ficha técnica">
          {rows.map((row, i) => (
            <li key={i} className="grid min-w-0 gap-2 rounded-xl border border-[var(--border-subtle)] p-2 sm:grid-cols-[1fr_1fr_6rem_auto] sm:items-end">
              <label className="grid min-w-0 gap-1 text-sm font-medium">
                Nome
                <Input value={row.name} maxLength={60} onChange={e => set(rows.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-medium">
                Valor
                <Input value={row.value} maxLength={200} onChange={e => set(rows.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)))} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-medium">
                Unidade
                <Input value={row.unit} maxLength={20} onChange={e => set(rows.map((r, j) => (j === i ? { ...r, unit: e.target.value } : r)))} />
              </label>
              <div className="flex flex-wrap gap-1">
                <Button type="button" variant="outline" aria-label={`Subir item ${i + 1}`} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</Button>
                <Button type="button" variant="outline" aria-label={`Descer item ${i + 1}`} disabled={i === rows.length - 1} onClick={() => move(i, i + 1)}>↓</Button>
                <Button type="button" variant="outline" aria-label={`Remover item ${i + 1}`} onClick={() => set(rows.filter((_, j) => j !== i))}>Remover</Button>
              </div>
            </li>
          ))}
        </ol>
        <Button type="button" variant="outline" className="justify-self-start" disabled={rows.length >= 50} onClick={() => set([...rows, { name: "", value: "", unit: "" }])}>
          Adicionar característica
        </Button>
      </div>
    </details>
  );
}

export const sheetToRows = (sheet: Array<{ name: string; value: string; unit?: string | null }> | null) =>
  JSON.stringify((sheet ?? []).map(i => ({ name: i.name, value: i.value, unit: i.unit ?? "" })));

/** Same canonical identity as the API: no accents, uppercase, single spaces. */
export const sheetKey = (name: string) => name.trim().replace(/\s+/g, " ").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
type ParentItem = { name: string; value: string; unit: string | null };
export type EffectiveRow = ParentItem & { key: string; origin: "INHERITED" | "OVERRIDDEN" | "OWN"; inherited: ParentItem | null };

/** Parent entries (as served, without the hidden ones) from the effective sheet returned by the API. */
export function parentItemsOf(sheet: TechnicalSheet) {
  return sheet.items.flatMap((i): ParentItem[] =>
    i.origin === "INHERITED" ? [{ name: i.name, value: i.value, unit: i.unit ?? null }] : i.origin === "OVERRIDDEN" && i.inherited ? [i.inherited] : []
  );
}

/** Effective sheet from the parent entries and the variant's own rows being edited (mirrors the API rule). */
export function effectiveRows(parent: ParentItem[], ownJson: string): EffectiveRow[] {
  const own = (JSON.parse(ownJson || "[]") as SheetRow[]).filter(r => r.name.trim());
  const ownByKey = new Map(own.map(r => [sheetKey(r.name), r]));
  const used = new Set<string>();
  const rows: EffectiveRow[] = parent.map(p => {
    const key = sheetKey(p.name);
    const mine = ownByKey.get(key);
    if (!mine) return { ...p, key, origin: "INHERITED", inherited: null };
    used.add(key);
    return { name: mine.name, value: mine.value, unit: mine.unit || null, key, origin: "OVERRIDDEN", inherited: p };
  });
  for (const r of own) {
    const key = sheetKey(r.name);
    if (!used.has(key)) rows.push({ name: r.name, value: r.value, unit: r.unit || null, key, origin: "OWN", inherited: null });
  }
  return rows;
}

