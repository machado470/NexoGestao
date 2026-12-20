import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { AbcReport, AbcTreeNode } from "@shared/commerce";

const muted = "text-sm text-[var(--text-muted)]";

/** Depth-first nodes whose every ancestor is expanded (roots are always visible). */
export function visibleTreeNodes(nodes: AbcTreeNode[], expanded: ReadonlySet<string>) {
  const visible: AbcTreeNode[] = [];
  const shown = new Set<string>();
  for (const node of nodes) {
    if (node.parentId === null || (shown.has(node.parentId) && expanded.has(node.parentId))) {
      visible.push(node);
      shown.add(node.categoryId);
    }
  }
  return visible;
}

/**
 * ECOM-15 — curva ABC por categoria em árvore. Valor próprio = vendas registradas na própria categoria; valor
 * consolidado = próprio + subcategorias pela hierarquia ATUAL. Só as categorias principais recebem classe.
 */
export function AbcCategoryTree({ data, format }: { data: AbcReport; format: (value: number) => string }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const nodes = data.tree?.nodes ?? [];
  const rootRow = new Map(data.rows.map(r => [r.categoryId, r]));
  const visible = visibleTreeNodes(nodes, expanded);
  const toggle = (id: string) =>
    setExpanded(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const withChildren = nodes.filter(n => n.childCount > 0).map(n => n.categoryId);
  return (
    <div className="space-y-2">
      <p role="note" className="rounded-xl border border-[var(--border-subtle)] px-3 py-2 text-sm">
        <strong>Visão em árvore pela hierarquia atual.</strong> {data.tree?.policy}
      </p>
      {withChildren.length ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setExpanded(new Set(withChildren))}>Expandir tudo</Button>
          <Button variant="outline" onClick={() => setExpanded(new Set())}>Recolher tudo</Button>
        </div>
      ) : null}
      <ul role="tree" aria-label="Categorias em árvore" className="space-y-2">
        {visible.map(node => {
          const row = node.depth === 0 ? rootRow.get(node.categoryId) : undefined;
          const open = expanded.has(node.categoryId);
          return (
            <li
              key={node.categoryId}
              role="treeitem"
              aria-level={node.depth + 1}
              aria-expanded={node.childCount ? open : undefined}
              className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3"
              style={{ marginInlineStart: `${Math.min(node.depth, 4) * 0.75}rem` }}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {node.childCount ? (
                  <Button
                    variant="outline"
                    className="h-8 px-2"
                    aria-label={`${open ? "Recolher" : "Expandir"} ${node.name}`}
                    onClick={() => toggle(node.categoryId)}
                  >
                    {open ? "−" : "+"}
                  </Button>
                ) : null}
                {node.depth === 0 ? (
                  <span
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-sm font-bold"
                    aria-label={row?.abcClass ? `Classe ${row.abcClass}` : "Sem contribuição positiva"}
                  >
                    {row?.abcClass ?? "–"}
                  </span>
                ) : null}
                <span className="min-w-0 break-words font-medium">{node.name}</span>
                <span className="rounded-lg border border-[var(--border-subtle)] px-2 text-xs">Nível {node.depth + 1}</span>
                {!node.active ? <span className="rounded-lg border border-dashed border-[var(--border-subtle)] px-2 text-xs">Inativa</span> : null}
              </div>
              <dl className="mt-2 grid min-w-0 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                <div className="flex min-w-0 flex-wrap justify-between gap-2">
                  <dt className={muted}>Próprio</dt>
                  <dd className="tabular-nums">{format(node.own.value)}</dd>
                </div>
                <div className="flex min-w-0 flex-wrap justify-between gap-2">
                  <dt className={muted}>Consolidado{node.childCount ? " (com subcategorias)" : ""}</dt>
                  <dd className="font-medium tabular-nums">
                    {format(node.consolidated.value)}
                    {data.total > 0 ? ` · ${Math.round((node.consolidated.value / data.total) * 10000) / 100}%` : ""}
                  </dd>
                </div>
              </dl>
              <p className={`${muted} break-words`}>
                {node.consolidated.orders} pedido(s) no consolidado
                {row?.cumulativePct != null ? ` · acum. ${row.cumulativePct}%` : ""}
              </p>
              {node.consolidated.unknownCostLines ? (
                <p className="break-words text-xs font-medium">
                  Margem incompleta: {format(node.consolidated.unknownCostRevenueCents)} vendidos sem custo conhecido
                </p>
              ) : null}
              {node.consolidated.estimatedRevenueCents ? (
                <p className={`${muted} break-words`}>
                  Inclui {format(node.consolidated.estimatedRevenueCents)} de faturamento de vendas antigas estimadas pela categoria atual
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
