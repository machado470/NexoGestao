import { Button } from "@/components/ui/button";

export function Pager({ label, page, pages, onPage, busy = false }: { label: string; page: number; pages: number; onPage: (page: number) => void; busy?: boolean }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={label} className="mt-3 flex items-center gap-2">
      <Button type="button" variant="outline" className="min-h-11" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>Anterior</Button>
      <span className="text-sm text-[var(--text-muted)]">Página {page} de {pages}</span>
      <Button type="button" variant="outline" className="min-h-11" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}>Próxima</Button>
    </nav>
  );
}
