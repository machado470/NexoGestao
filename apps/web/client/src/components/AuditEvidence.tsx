import { ArrowRight, Copy, ExternalLink } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { auditChanges, auditFieldLabel, auditFieldValue, auditRecordRoute } from "@/lib/audit-evidence";

/** Antes e depois do registro. Sem os dois lados gravados, diz isso em vez de reconstruir. */
export function AuditChanges({ metadata, currency }: { metadata: unknown; currency?: string }) {
  const changes = auditChanges(metadata);
  if (!changes.length) return null;
  return (
    <section aria-labelledby="audit-changes-title">
      <h2 id="audit-changes-title" className="font-semibold text-[var(--text-primary)]">O que mudou</h2>
      <ul className="mt-3 space-y-2">
        {changes.map(change => (
          <li key={change.field} className="min-w-0 rounded-xl border border-[var(--border-subtle)] p-3">
            <p className="text-xs text-[var(--text-muted)]">{auditFieldLabel(change.field)}</p>
            <div className="mt-1 grid min-w-0 items-center gap-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-3">
              <p className="min-w-0 break-words text-[var(--text-secondary)]"><span className="sr-only">Antes: </span>{auditFieldValue(change.field, change.before, currency)}</p>
              <ArrowRight aria-hidden="true" className="size-4 shrink-0 rotate-90 text-[var(--nx-brand-text,var(--accent-primary))] sm:rotate-0" />
              <p className="min-w-0 break-words font-semibold text-[var(--text-primary)]"><span className="sr-only">Depois: </span>{auditFieldValue(change.field, change.after, currency)}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AuditRecordActions({ type, id, eventId, actorPersonId, onSameRecord, onSameActor }: {
  type?: string | null; id?: string | null; eventId: string; actorPersonId?: string | null;
  onSameRecord: () => void; onSameActor: () => void;
}) {
  const route = auditRecordRoute(type, id);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(eventId);
      toast.success("Identificador copiado.");
    } catch {
      toast.error("Não foi possível copiar o identificador.");
    }
  };
  return (
    <div className="flex min-w-0 flex-wrap gap-2">
      {type && id ? <Button type="button" variant="outline" className="min-h-11" onClick={onSameRecord}>Histórico deste registro</Button> : null}
      {actorPersonId ? <Button type="button" variant="outline" className="min-h-11" onClick={onSameActor}>Ações desta pessoa</Button> : null}
      {route ? <Link href={route} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium underline underline-offset-4"><ExternalLink aria-hidden="true" className="size-4" />Abrir registro</Link> : null}
      <Button type="button" variant="ghost" className="min-h-11" onClick={() => void copy()}><Copy aria-hidden="true" className="size-4" />Copiar identificador</Button>
    </div>
  );
}
