import { useMemo, useState } from "react";
import { toast } from "sonner";
import { GitMerge, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";

/**
 * F2 · Lote 10 (complemento) — possíveis duplicados e unificação.
 *
 * Gestores e administradores veem os grupos (mesmo CPF/CNPJ ou mesmo nome), sem documento nem telefone
 * completo. Só o administrador unifica: escolhe o cadastro principal, confere a prévia (o que muda de dono,
 * o que é completado e o que impede) e confirma. Nada é apagado: o duplicado fica inativo e aponta para o
 * principal.
 */
export const MERGE_RELATION_LABELS: Record<string, [string, string]> = {
  serviceOrders: ["O.S.", "O.S."],
  appointments: ["agendamento", "agendamentos"],
  charges: ["cobrança", "cobranças"],
  salesOrders: ["pedido de venda", "pedidos de venda"],
  serviceQuotes: ["orçamento", "orçamentos"],
  invoices: ["fatura", "faturas"],
  fiscalDrafts: ["nota em preparo", "notas em preparo"],
  whatsAppConversations: ["conversa", "conversas"],
  whatsAppMessages: ["mensagem", "mensagens"],
  timelineEvents: ["evento do histórico", "eventos do histórico"],
};

const FILL_LABELS: Record<string, string> = { email: "e-mail", cpfCnpj: "CPF/CNPJ", address: "endereço" };

/** Resumo legível do que a unificação leva para o cadastro principal (só itens com quantidade). */
export function describeMergeMoves(moves: Record<string, number> | null | undefined): string[] {
  if (!moves) return [];
  return Object.entries(MERGE_RELATION_LABELS)
    .filter(([key]) => (moves[key] ?? 0) > 0)
    .map(([key, [one, many]]) => `${moves[key]} ${moves[key] === 1 ? one : many}`);
}

type Group = { reason: "DOCUMENT" | "NAME"; customers: Array<{ id: string; name: string; active: boolean; createdAt: string; phoneEnding: string | null; hasEmail: boolean }> };

export function CustomerDuplicatesDialog({ open, onOpenChange, canMerge, onOpenCustomer }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canMerge: boolean;
  onOpenCustomer: (id: string) => void;
}) {
  const utils = trpc.useUtils();
  const duplicates = trpc.customers.duplicates.useQuery(undefined, { enabled: open, staleTime: 30_000 });
  const [pair, setPair] = useState<{ targetId: string; sourceId: string } | null>(null);
  const [principal, setPrincipal] = useState<Record<number, string>>({});
  const preview = trpc.customers.mergePreview.useQuery(pair ?? { targetId: "", sourceId: "" }, { enabled: Boolean(pair) && canMerge, retry: false, staleTime: 0 });
  const merge = trpc.customers.merge.useMutation();
  const groups: Group[] = duplicates.data?.groups ?? [];

  const principalOf = (index: number, group: Group) =>
    principal[index] ?? (group.customers.find(c => c.active) ?? group.customers[0])?.id;

  const confirmMerge = async () => {
    if (!pair || !preview.data) return;
    try {
      const result = await merge.mutateAsync({
        targetId: pair.targetId,
        sourceId: pair.sourceId,
        expectedTargetUpdatedAt: preview.data.target.updatedAt,
        expectedSourceUpdatedAt: preview.data.source.updatedAt,
        confirm: true,
      });
      toast.success(result.replay ? "Esses cadastros já estavam unificados." : `Cadastros unificados em ${preview.data.target.name}.`);
      setPair(null);
      await Promise.allSettled([utils.customers.duplicates.invalidate(), utils.customers.list.invalidate(), utils.customers.page.invalidate(), utils.customers.workspace.invalidate()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível unificar os cadastros.");
      await preview.refetch();
    }
  };

  const movesText = useMemo(() => describeMergeMoves(preview.data?.moves), [preview.data]);

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) setPair(null); onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] w-full max-w-[720px] overflow-y-auto">
        {pair ? (
          <>
            <DialogHeader>
              <DialogTitle>Unificar cadastros</DialogTitle>
              <DialogDescription>Confira o que muda antes de confirmar. O duplicado fica inativo e aponta para o principal; nada é apagado.</DialogDescription>
            </DialogHeader>
            {preview.isLoading ? <p className="text-sm text-[var(--text-muted)]">Carregando a prévia…</p> : null}
            {preview.error ? <p role="alert" className="text-sm text-[var(--danger)]">{preview.error.message}</p> : null}
            {preview.data ? (
              <div className="space-y-3 text-sm" data-customer-merge-preview>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-[var(--accent-primary)]/50 bg-[var(--accent-soft)] p-3">
                    <p className="text-xs text-[var(--text-muted)]">Fica (principal)</p>
                    <p className="font-semibold text-[var(--text-primary)]">{preview.data.target.name}</p>
                    {preview.data.target.phoneEnding ? <p className="text-xs text-[var(--text-secondary)]">Telefone final {preview.data.target.phoneEnding}</p> : null}
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
                    <p className="text-xs text-[var(--text-muted)]">Será incorporado</p>
                    <p className="font-semibold text-[var(--text-primary)]">{preview.data.source.name}</p>
                    {preview.data.source.phoneEnding ? <p className="text-xs text-[var(--text-secondary)]">Telefone final {preview.data.source.phoneEnding}</p> : null}
                  </div>
                </div>
                <p className="text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)]">Vai para o principal:</strong> {movesText.length ? movesText.join(", ") : "nenhum vínculo"}.
                </p>
                {preview.data.fill.length ? <p className="text-[var(--text-secondary)]"><strong className="text-[var(--text-primary)]">Completa no principal:</strong> {preview.data.fill.map(f => FILL_LABELS[f] ?? f).join(", ")}.</p> : null}
                {preview.data.discards.length || preview.data.keepsSourcePhone ? (
                  <p className="text-[var(--text-secondary)]">O principal mantém {[...preview.data.discards.map(f => `o ${FILL_LABELS[f] ?? f}`), ...(preview.data.keepsSourcePhone ? ["o telefone"] : [])].join(" e ")}; o contato do duplicado fica anotado nas observações.</p>
                ) : null}
                {preview.data.blockers.length ? (
                  <ul role="alert" className="list-disc space-y-1 pl-5 text-[var(--danger)]">
                    {preview.data.blockers.map(b => <li key={b.code}>{b.message}</li>)}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <DialogFooter className="gap-2">
              <Button variant="outline" className="min-h-11" onClick={() => setPair(null)} disabled={merge.isPending}>Voltar</Button>
              <Button className="min-h-11" data-customer-merge-confirm onClick={() => void confirmMerge()} disabled={!preview.data || preview.data.blockers.length > 0 || merge.isPending}>
                {merge.isPending ? "Unificando…" : "Confirmar unificação"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Possíveis duplicados</DialogTitle>
              <DialogDescription>
                Cadastros com o mesmo CPF/CNPJ ou o mesmo nome. {canMerge ? "Escolha o principal de cada grupo e unifique os demais." : "Peça a um administrador para unificar."}
              </DialogDescription>
            </DialogHeader>
            {duplicates.isLoading ? <p className="text-sm text-[var(--text-muted)]">Procurando…</p> : null}
            {duplicates.error ? <p role="alert" className="text-sm text-[var(--danger)]">{duplicates.error.message}</p> : null}
            {duplicates.data && !groups.length ? <p className="text-sm text-[var(--text-secondary)]">Nenhum possível duplicado encontrado.</p> : null}
            <ul className="space-y-3" data-customer-duplicates>
              {groups.map((group, index) => {
                const targetId = principalOf(index, group);
                return (
                  <li key={`${group.reason}-${index}`} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
                    <p className="mb-2 text-xs font-medium text-[var(--text-muted)]">{group.reason === "DOCUMENT" ? "Mesmo CPF/CNPJ" : "Mesmo nome"}</p>
                    <ul className="space-y-2">
                      {group.customers.map(c => (
                        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex min-w-0 items-center gap-2">
                            {canMerge ? <input type="radio" name={`principal-${index}`} checked={targetId === c.id} onChange={() => setPrincipal(p => ({ ...p, [index]: c.id }))} aria-label={`Manter ${c.name} como principal`} className="accent-[var(--accent-primary)]" /> : null}
                            <span className="truncate text-sm text-[var(--text-primary)]">{c.name}</span>
                            <span className="text-xs text-[var(--text-muted)]">{[c.phoneEnding ? `tel. final ${c.phoneEnding}` : null, c.active ? null : "inativo", new Date(c.createdAt).toLocaleDateString("pt-BR")].filter(Boolean).join(" · ")}</span>
                          </label>
                          <span className="flex gap-2">
                            <Button variant="ghost" size="sm" className="min-h-9" onClick={() => onOpenCustomer(c.id)}>Abrir</Button>
                            {canMerge && targetId !== c.id ? (
                              <Button variant="outline" size="sm" className="min-h-9" data-customer-merge-start onClick={() => targetId && setPair({ targetId, sourceId: c.id })}>
                                <GitMerge className="size-4" aria-hidden="true" />Unificar no principal
                              </Button>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                );
              })}
            </ul>
            {duplicates.data?.truncated ? <p className="text-xs text-[var(--text-muted)]">Mostrando os primeiros grupos de uma carteira grande.</p> : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CustomerDuplicatesTrigger({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} data-customer-duplicates-trigger className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-2 text-left text-sm text-[var(--text-secondary)] hover:border-[var(--accent-primary)]/40">
      <span className="flex items-center gap-2"><Users className="size-4 text-[var(--accent-text)]" aria-hidden="true" />Possíveis duplicados (mesmo CPF/CNPJ ou nome)</span>
      <span className="font-medium text-[var(--accent-text)]">Revisar</span>
    </button>
  );
}
