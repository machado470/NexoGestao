import {
  normalizeGlobalSearchResults,
  searchGroups,
  type SearchResult,
} from "@/lib/global-search-results";
import { searchDestinations } from "@/lib/search-destinations";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  Search,
  X,
  Users,
  Calendar,
  Briefcase,
  DollarSign,
  Loader,
  ArrowRight,
  BookOpen,
  Package,
  Plus,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/contexts/AuthContext";

function getResultIcon(type: SearchResult["type"]) {
  switch (type) {
    case "customer":
      return <Users className="h-4 w-4" />;
    case "appointment":
      return <Calendar className="h-4 w-4" />;
    case "serviceOrder":
      return <Briefcase className="h-4 w-4" />;
    case "charge":
      return <DollarSign className="h-4 w-4" />;
    case "product":
      return <Package className="h-4 w-4" />;
    case "service":
      return <BookOpen className="h-4 w-4" />;
    default:
      return <Search className="h-4 w-4" />;
  }
}

const GROUP_LIMIT = 5;

function ResultGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label}>
      <h3 className="px-3 pb-1 pt-2 text-xs font-semibold text-[var(--modal-section-muted)]">{label}</h3>
      {children}
    </section>
  );
}

function ResultRow({ icon, title, subtitle, onSelect }: { icon: ReactNode; title: string; subtitle?: string; onSelect: () => void }) {
  return (
    <button
      type="button"
      data-search-result=""
      onClick={onSelect}
      className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-[var(--accent-soft)] focus-visible:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ring)]"
    >
      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--field-border)] bg-[var(--field-bg)] text-[var(--modal-section-muted)]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-[var(--app-overlay-text)]">{title}</span>
        {subtitle ? <span className="block truncate text-xs text-[var(--modal-section-muted)]">{subtitle}</span> : null}
      </span>
    </button>
  );
}

function SearchingLine() {
  return (
    <div role="status" className="flex items-center justify-center gap-2 p-4 text-[var(--modal-section-muted)]">
      <Loader aria-hidden="true" className="h-4 w-4 animate-spin" />
      <span className="text-sm">Buscando...</span>
    </div>
  );
}

function SearchError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="p-4 text-sm text-[var(--app-overlay-text)]">
      <p>Não foi possível carregar a busca.</p>
      <button type="button" className="mt-2 min-h-11 font-semibold" onClick={onRetry}>Tentar novamente</button>
    </div>
  );
}

export function GlobalSearch({
  compact = false,
  keyboardShortcut = false,
  onNavigate,
}: {
  compact?: boolean;
  keyboardShortcut?: boolean;
  onNavigate?: () => void;
}) {
  const { isAuthenticated, isInitializing, role } = useAuth();
  const entitlements = useCommercialEntitlements();
  const canQuery = isAuthenticated && !isInitializing;

  const [, navigate] = useLocation();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const shortcutEnabled = keyboardShortcut && !compact && canQuery;

  useEffect(() => {
    if (!shortcutEnabled) return;
    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      // Do not steal focus from a modal/dialog or a hidden search input.
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') ||
          !inputRef.current || inputRef.current.getClientRects().length === 0) return;
      event.preventDefault();
      inputRef.current.focus();
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [shortcutEnabled]);

  const globalSearchQuery = trpc.globalSearch.search.useQuery(
    {
      query: debouncedQuery,
    },
    {
      enabled: canQuery && debouncedQuery.trim().length >= 2,
      retry: false,
      refetchOnWindowFocus: false,
    }
  );

  useEffect(() => {
    if (!canQuery) {
      setDebouncedQuery("");
      return;
    }

    const trimmed = query.trim();

    if (trimmed.length < 2) {
      setDebouncedQuery("");
      return;
    }

    const timeout = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 250);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [canQuery, query]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        searchRef.current &&
        !searchRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const currentQuery = query.trim();
  const matchesQuery =
    currentQuery.length >= 2 && currentQuery === debouncedQuery;
  const normalized = normalizeGlobalSearchResults(globalSearchQuery.data, role);
  const isSearching =
    canQuery &&
    currentQuery.length >= 2 &&
    (!matchesQuery ||
      globalSearchQuery.isLoading ||
      globalSearchQuery.isFetching);
  const hasSearchError =
    canQuery &&
    matchesQuery &&
    !isSearching &&
    (globalSearchQuery.isError || !normalized.valid);
  const results =
    matchesQuery && !isSearching && !hasSearchError ? normalized.results : [];

  const destinations = canQuery ? searchDestinations(currentQuery, role, entitlements) : [];
  const groups = searchGroups
    .map(group => ({ ...group, items: results.filter(result => result.type === group.type) }))
    .filter(group => group.items.length > 0);
  const missing = matchesQuery && !isSearching ? normalized.unavailable ?? [] : [];
  const leaveTo = (route: string) => {
    navigate(route);
    onNavigate?.();
    setQuery("");
    setDebouncedQuery("");
    setIsOpen(false);
  };
  /** Setas percorrem os resultados; Tab e leitores de tela continuam funcionando como botões comuns. */
  const moveFocus = (event: ReactKeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(searchRef.current?.querySelectorAll<HTMLElement>("[data-search-result]") ?? []);
    if (!items.length) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowDown" ? 1 : -1);
    if (index < 0) inputRef.current?.focus();
    else items[Math.min(index, items.length - 1)].focus();
  };

  const handleSelectResult = (result: SearchResult) => {
    if (
      !matchesQuery ||
      isSearching ||
      hasSearchError ||
      !canVisitMobileRoute(role, result.route)
    )
      return;
    leaveTo(result.route);
  };

  return (
    <div ref={searchRef} onKeyDown={moveFocus} className={`relative min-w-0 w-full ${compact ? "flex min-h-0 flex-col" : ""}`}>
      <div
        className="nexo-search-input relative min-w-0 h-11 shrink-0"
        style={{
          backgroundColor: "var(--field-bg)",
          borderColor: "var(--field-border)",
        }}
      >
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 transform text-[var(--modal-section-muted)]" />

        <input
          ref={inputRef}
          type="text"
          aria-label="Busca global"
          aria-keyshortcuts={shortcutEnabled ? "Control+K Meta+K" : undefined}
          onKeyDown={event => {
            if (shortcutEnabled && event.key === "Escape" && isOpen) setIsOpen(false);
          }}
          placeholder={
            canQuery
              ? compact
                ? "Buscar..."
                : "Buscar clientes, O.S., produtos..."
              : "Entre para pesquisar"
          }
          value={query}
          disabled={!canQuery}
          onChange={e => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          className={`h-full min-w-0 w-full bg-transparent py-2 pl-9 ${shortcutEnabled && !query ? "pr-16" : "pr-9"} text-base text-[var(--app-overlay-text)] placeholder:text-[var(--modal-section-muted)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60`}
        />

        {shortcutEnabled && !query ? (
          <kbd aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-[var(--field-border)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">Ctrl K</kbd>
        ) : null}

        {query ? (
          <button
            type="button"
            aria-label="Limpar busca"
            onClick={() => {
              setQuery("");
              setDebouncedQuery("");
              setIsOpen(false);
            }}
            className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center transform text-[var(--modal-section-muted)] transition-colors hover:text-[var(--app-overlay-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {isOpen && canQuery && (
        <div
          className={`nexo-floating-panel z-50 mt-2 overflow-hidden rounded-[var(--radius-surface)] p-1 ${compact ? "relative flex min-h-0 flex-col overflow-y-auto overscroll-contain" : "absolute left-0 right-0 top-full max-h-96"}`}
          style={{
            backgroundColor: "var(--app-overlay-surface)",
            borderColor: "var(--app-overlay-border)",
          }}
        >
          {results.length > 0 || destinations.length > 0 ? (
            <div
              className={compact ? "min-h-0 overflow-y-auto overscroll-contain" : "max-h-[min(24rem,45dvh)] overflow-y-auto"}
              data-scrollbar="nexo"
            >
              {destinations.length ? (
                <ResultGroup label="Ir para">
                  {destinations.map(item => (
                    <ResultRow
                      key={item.key}
                      icon={item.kind === "create" ? <Plus className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}
                      title={item.label}
                      onSelect={() => leaveTo(item.route)}
                    />
                  ))}
                </ResultGroup>
              ) : null}
              {groups.map(group => (
                <ResultGroup key={group.type} label={group.label}>
                  {group.items.slice(0, GROUP_LIMIT).map(result => (
                    <ResultRow
                      key={`${result.type}-${result.id}`}
                      icon={getResultIcon(result.type)}
                      title={result.title}
                      subtitle={result.subtitle}
                      onSelect={() => handleSelectResult(result)}
                    />
                  ))}
                  {group.items.length > GROUP_LIMIT ? (
                    <p className="px-3 pb-2 text-xs text-[var(--modal-section-muted)]">Há mais resultados. Continue digitando para refinar.</p>
                  ) : null}
                </ResultGroup>
              ))}
              {isSearching ? <SearchingLine /> : null}
              {hasSearchError ? <SearchError onRetry={() => void globalSearchQuery.refetch()} /> : null}
              {missing.length && !isSearching ? (
                <p role="status" className="px-3 py-2 text-xs text-[var(--modal-section-muted)]">Não foi possível consultar {missing.join(", ")} agora.</p>
              ) : null}
            </div>
          ) : isSearching ? (
            <SearchingLine />
          ) : hasSearchError ? (
            <SearchError onRetry={() => void globalSearchQuery.refetch()} />
          ) : query.trim().length >= 2 ? (
            <div className="p-4 text-center text-sm text-[var(--modal-section-muted)]">
              Nenhum resultado para essa busca.{missing.length ? ` Não foi possível consultar ${missing.join(", ")} agora.` : ""}
            </div>
          ) : (
            <p className="p-3 text-sm text-[var(--modal-section-muted)]">
              Digite pelo menos 2 caracteres.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
