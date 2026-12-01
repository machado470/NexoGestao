import { useState } from "react";
import { Tags } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormModal } from "@/components/app-modal-system";
import { categoryName, type ProductCategory } from "@shared/commerce";

const muted = "text-sm text-[var(--text-muted)]";

/**
 * ECOM-01 — flat list of product categories. No deletion: deactivating keeps history (products keep
 * the category and reports keep showing it) and removes it from new assignments.
 */
export function ProductCategoriesManager({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "status"; text: string } | null>(null);
  const utils = trpc.useUtils();
  const categories = trpc.commerce.productCategories.useQuery(undefined, { enabled: open });
  const create = trpc.commerce.createProductCategory.useMutation();
  const update = trpc.commerce.updateProductCategory.useMutation();
  const busy = create.isPending || update.isPending;

  const done = async (text: string) => {
    setMessage({ tone: "status", text });
    await utils.commerce.productCategories.invalidate();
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
      const created = await create.mutateAsync({ name: value });
      setName("");
      await done(`Categoria "${created.name}" disponível.`);
    } catch (error) {
      fail(error);
    }
  };
  const save = async (category: ProductCategory, patch: { name?: string; active?: boolean }) => {
    try {
      await update.mutateAsync({ id: category.id, expectedVersion: category.version, ...patch });
      setEditing(null);
      await done(patch.active === false ? `"${category.name}" inativada.` : patch.active ? `"${category.name}" reativada.` : "Categoria renomeada.");
    } catch (error) {
      fail(error);
    }
  };

  return (
    <>
      <Button variant="outline" onClick={() => { setMessage(null); setOpen(true); }}>
        <Tags className="mr-2 h-4 w-4" />
        Categorias
      </Button>
      <FormModal
        open={open}
        onOpenChange={next => { if (!busy) setOpen(next); }}
        title="Categorias de produto"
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
            Categorias não são excluídas: inativar mantém o histórico e impede novas atribuições.
          </p>
          <form
            className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={e => { e.preventDefault(); void add(); }}
          >
            <label className="grid min-w-0 flex-1 gap-2 font-medium">
              Nova categoria
              <Input value={name} maxLength={60} disabled={busy} onChange={e => setName(e.target.value)} placeholder="Ex.: Material elétrico" />
            </label>
            <Button type="submit" disabled={busy || name.trim().length < 2}>
              {create.isPending ? "Salvando…" : "Adicionar"}
            </Button>
          </form>
          {message ? (
            <p role={message.tone === "error" ? "alert" : "status"} className={message.tone === "error" ? "text-[var(--danger)]" : "font-medium"}>
              {message.text}
            </p>
          ) : null}
          {categories.isLoading ? <p role="status">Carregando categorias…</p> : null}
          {categories.error ? <p role="alert" className="text-[var(--danger)]">Não foi possível carregar as categorias.</p> : null}
          {categories.data && !categories.data.length ? <p className={muted}>Nenhuma categoria cadastrada.</p> : null}
          <ul className="space-y-2" aria-label="Categorias cadastradas">
            {(categories.data ?? []).map(category => (
              <li key={category.id} className="rounded-xl border border-[var(--border-subtle)] p-3">
                {editing?.id === category.id ? (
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
                      <p className={muted}>{category.productCount} produto(s)</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" disabled={busy} onClick={() => setEditing({ id: category.id, name: category.name })}>
                        Renomear
                      </Button>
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
