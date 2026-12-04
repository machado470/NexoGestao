import { useState } from "react";
import { BadgeCheck, Tags } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AppSelect } from "@/components/app-system";
import { FormModal } from "@/components/app-modal-system";
import { categoryName, type ProductCategory } from "@shared/commerce";

const muted = "text-sm text-[var(--text-muted)]";
/** AppSelect sentinel for "no parent" (Radix rejects an empty value). */
const TOP = "top";

const copy = {
  category: { button: "Categorias", title: "Categorias de produto", noun: "categoria", placeholder: "Ex.: Material elétrico", Icon: Tags },
  brand: { button: "Marcas", title: "Marcas de produto", noun: "marca", placeholder: "Ex.: Marca Fictícia", Icon: BadgeCheck },
} as const;

/**
 * ECOM-01 — flat lists of the catalog (categories and brands), same rules for both. No deletion:
 * deactivating keeps history and removes the item from new assignments.
 */
export function ProductCategoriesManager({ onChanged }: { onChanged: () => void }) {
  return <CatalogListManager kind="category" onChanged={onChanged} />;
}
export function ProductBrandsManager({ onChanged }: { onChanged: () => void }) {
  return <CatalogListManager kind="brand" onChanged={onChanged} />;
}

function useCatalogList(kind: "category" | "brand", enabled: boolean) {
  // `kind` is fixed per component instance, so the hook order never changes.
  const utils = trpc.useUtils();
  if (kind === "category") {
    return {
      list: trpc.commerce.productCategories.useQuery(undefined, { enabled }),
      create: trpc.commerce.createProductCategory.useMutation(),
      update: trpc.commerce.updateProductCategory.useMutation(),
      invalidate: () => utils.commerce.productCategories.invalidate(),
    };
  }
  return {
    list: trpc.commerce.productBrands.useQuery(undefined, { enabled }),
    create: trpc.commerce.createProductBrand.useMutation(),
    update: trpc.commerce.updateProductBrand.useMutation(),
    invalidate: () => utils.commerce.productBrands.invalidate(),
  };
}

function CatalogListManager({ kind, onChanged }: { kind: "category" | "brand"; onChanged: () => void }) {
  const text = copy[kind];
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  // ECOM-01 hierarchy (categories only).
  const hierarchical = kind === "category";
  const [parent, setParent] = useState(TOP);
  const [moving, setMoving] = useState<{ id: string; parentId: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "status"; text: string } | null>(null);
  const { list: categories, create, update, invalidate } = useCatalogList(kind, open);
  const busy = create.isPending || update.isPending;

  const done = async (text: string) => {
    setMessage({ tone: "status", text });
    await invalidate();
    onChanged();
  };
  const fail = (error: unknown) =>
    setMessage({ tone: "error", text: error instanceof Error ? error.message : "Não foi possível salvar. Nada foi gravado." });
  const parsed = (value: string) => {
    const result = categoryName.safeParse(value);
    if (!result.success) {
      setMessage({ tone: "error", text: "O nome deve ter de 2 a 60 caracteres e não pode começar com =, +, - ou @." });
      return null;
    }
    return result.data.replace(/\s+/g, " ");
  };

  const add = async () => {
    const value = parsed(name);
    if (!value) return;
    try {
      const created = await (create.mutateAsync as (input: { name: string; parentId?: string }) => Promise<{ name: string }>)({
        name: value,
        ...(hierarchical && parent !== TOP ? { parentId: parent } : {}),
      });
      setName("");
      await done(`${text.noun === "marca" ? "Marca" : "Categoria"} "${created.name}" disponível.`);
    } catch (error) {
      fail(error);
    }
  };
  const save = async (category: ProductCategory, patch: { name?: string; active?: boolean; parentId?: string }) => {
    try {
      await (update.mutateAsync as (input: { id: string; expectedVersion: number; name?: string; active?: boolean; parentId?: string }) => Promise<unknown>)({
        id: category.id, expectedVersion: category.version, ...patch,
      });
      setEditing(null);
      setMoving(null);
      await done(
        patch.active === false ? `"${category.name}" inativada.` : patch.active ? `"${category.name}" reativada.`
          : patch.parentId !== undefined ? `"${category.name}" movida.` : `${text.noun === "marca" ? "Marca" : "Categoria"} renomeada.`,
      );
    } catch (error) {
      fail(error);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => { setMessage(null); setOpen(true); }}>
        <text.Icon className="mr-2 h-4 w-4" />
        {text.button}
      </Button>
      <FormModal
        open={open}
        onOpenChange={next => { if (!busy) setOpen(next); }}
        title={text.title}
        closeBlocked={busy}
        footer={
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
            Fechar
          </Button>
        }
      >
        <div className="min-w-0 space-y-4 text-sm">
          <p className={muted}>
            Lista única da empresa. Nomes iguais sem acento ou maiúsculas são tratados como a mesma categoria.
            Nada é excluído: inativar mantém o histórico e impede novas atribuições.
            {hierarchical ? " Até 5 níveis; para inativar uma categoria, inative antes as subcategorias ativas." : ""}
          </p>
          <form
            className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={e => { e.preventDefault(); void add(); }}
          >
            <label className="grid min-w-0 flex-1 gap-2 font-medium">
              Nova {text.noun}
              <Input value={name} maxLength={60} disabled={busy} onChange={e => setName(e.target.value)} placeholder={text.placeholder} />
            </label>
            {hierarchical ? (
              <label className="grid min-w-0 gap-2 font-medium sm:w-56">
                Dentro de
                <AppSelect
                  ariaLabel="Categoria principal da nova categoria"
                  value={parent}
                  onValueChange={setParent}
                  options={[{ value: TOP, label: "Categoria principal" }, ...(categories.data ?? []).filter(c => c.active && (c.depth ?? 1) < 5).map(c => ({ value: c.id, label: c.path ?? c.name }))]}
                />
              </label>
            ) : null}
            <Button type="submit" disabled={busy || name.trim().length < 2}>
              {create.isPending ? "Salvando…" : "Adicionar"}
            </Button>
          </form>
          {message ? (
            <p role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "text-[var(--danger)]" : "font-medium"}>
              {message.text}
            </p>
          ) : null}
          {categories.isLoading ? <p role="status">Carregando…</p> : null}
          {categories.error ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar a lista.</p> : null}
          {categories.data && !categories.data.length ? <p className={muted}>Nenhuma {text.noun} cadastrada.</p> : null}
          <ul className="space-y-2" aria-label={`${text.button} cadastradas`}>
            {(categories.data ?? []).map(category => (
              <li
                key={category.id}
                className="rounded-xl border border-[var(--border-subtle)] p-3"
                style={hierarchical ? { marginLeft: `${Math.min(4, (category.depth ?? 1) - 1) * 0.75}rem` } : undefined}
              >
                {moving?.id === category.id ? (
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
                    <label className="grid min-w-0 flex-1 gap-2 font-medium">
                      Mover “{category.name}” para
                      <AppSelect
                        ariaLabel={`Novo lugar de ${category.name}`}
                        value={moving.parentId}
                        onValueChange={v => setMoving({ id: category.id, parentId: v })}
                        options={[
                          { value: TOP, label: "Categoria principal" },
                          ...(categories.data ?? [])
                            .filter(c => c.id !== category.id && !(c.path ?? "").startsWith(`${category.path ?? category.name} › `))
                            .map(c => ({ value: c.id, label: c.path ?? c.name })),
                        ]}
                      />
                    </label>
                    <div className="flex gap-2">
                      <Button disabled={busy} onClick={() => void save(category, { parentId: moving.parentId === TOP ? "" : moving.parentId })}>
                        Confirmar
                      </Button>
                      <Button variant="outline" disabled={busy} onClick={() => setMoving(null)}>Cancelar</Button>
                    </div>
                  </div>
                ) : editing?.id === category.id ? (
                  <form
                    className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end"
                    onSubmit={e => {
                      e.preventDefault();
                      const value = parsed(editing.name);
                      if (value) void save(category, { name: value });
                    }}
                  >
                    <label className="grid min-w-0 flex-1 gap-2 font-medium">
                      Nome
                      <Input value={editing.name} maxLength={60} autoFocus onChange={e => setEditing({ ...editing, name: e.target.value })} />
                    </label>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={busy}>Salvar</Button>
                      <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancelar</Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words font-medium">
                        {category.name}
                        {!category.active ? <span className={`${muted} ml-2`}>(inativa)</span> : null}
                      </p>
                      {hierarchical && (category.depth ?? 1) > 1 ? <p className={`${muted} break-words`}>{category.path}</p> : null}
                      <p className={muted}>{category.productCount} produto(s)</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" disabled={busy} onClick={() => setEditing({ id: category.id, name: category.name })}>
                        Renomear
                      </Button>
                      {hierarchical ? (
                        <Button variant="outline" disabled={busy} onClick={() => setMoving({ id: category.id, parentId: category.parentId ?? TOP })}>
                          Mover
                        </Button>
                      ) : null}
                      <Button variant="outline" disabled={busy} onClick={() => void save(category, { active: !category.active })}>
                        {category.active ? "Inativar" : "Reativar"}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </FormModal>
    </>
  );
}
