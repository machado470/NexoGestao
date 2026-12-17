import { useEffect, useRef, useState } from "react";
import { BriefcaseBusiness, Clock } from "lucide-react";
import { transientReadOptions } from "@/lib/read-query-retry";
import { serviceDuration } from "@/lib/service-duration";
import { trpc } from "@/lib/trpc";
import type { CatalogItem } from "@shared/service-catalog";

/** A foto (até 64 KB) só é pedida quando o cartão chega perto da tela. */
function ShowcasePhoto({ id }: { id: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element || near) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setNear(true);
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);
  const photo = trpc.serviceCatalog.photo.useQuery({ id }, { ...transientReadOptions, enabled: near });
  return (
    <span ref={box} className="grid size-full place-items-center">
      {photo.data?.photoBase64
        ? <img src={`data:image/jpeg;base64,${photo.data.photoBase64}`} alt="" className="size-full object-cover" />
        : <BriefcaseBusiness aria-hidden="true" strokeWidth={1.25} className="size-10 text-[var(--text-muted)]" />}
    </span>
  );
}

/** Vitrine do catálogo: foto, nome, preço de referência e duração. O cartão inteiro abre os detalhes. */
export function ServiceShowcaseCard({ item, price, onOpen }: { item: CatalogItem; price: string; onOpen: (trigger: HTMLElement) => void }) {
  const duration = serviceDuration(item.durationMinutes);
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={event => onOpen(event.currentTarget)}
      className="flex h-full w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-left transition-colors hover:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
    >
      <span className="relative block aspect-[4/3] w-full shrink-0 overflow-hidden bg-[var(--surface-primary)]">
        {item.hasPhoto ? <ShowcasePhoto id={item.id} /> : <span className="grid size-full place-items-center"><BriefcaseBusiness aria-hidden="true" strokeWidth={1.25} className="size-10 text-[var(--text-muted)]" /></span>}
        {item.active ? null : <span className="absolute left-2 top-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 py-0.5 text-xs font-medium">Arquivado</span>}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 p-3">
        <span className="line-clamp-2 break-words text-sm font-semibold leading-snug">{item.name}</span>
        <span className="truncate text-xs text-[var(--text-secondary)]">{item.code}</span>
        <span className="mt-auto min-w-0 break-words pt-1 text-base font-bold tabular-nums">{price}</span>
        <span className="flex items-center gap-1 text-xs text-[var(--text-secondary)]"><Clock aria-hidden="true" className="size-3.5 shrink-0" />{duration ?? "Duração não informada"}</span>
      </span>
    </button>
  );
}
