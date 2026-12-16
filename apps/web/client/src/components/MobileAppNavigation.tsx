import { useEffect, useState, type ComponentType } from "react";
import { ChevronDown, ChevronRight, House, Menu, Plus, Search, Star } from "lucide-react";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isFinanceAreaRoute } from "@/lib/finance-navigation";
import { GlobalSearch } from "@/components/GlobalSearch";
import { useOperationalMemoryState } from "@/hooks/useOperationalMemory";
import { MOBILE_TAB_LABELS, mobileTabIds, toggleFavoriteId, visibleFavorites } from "@/lib/mobile-tabs";
import {
  navigationCommercialAttributes,
  type NavigationCommercialInfo,
  type TenantEntitlements,
} from "@/lib/commercial-navigation";

type Item = {
  id: string;
  label: string;
  route: string;
  icon: ComponentType<{ className?: string }>;
  commercial?: NavigationCommercialInfo;
};
type Section = { id: string; label: string; items: Item[] };
export function MobileAppNavigation({
  sections,
  location,
  financeAllowed,
  onNavigate,
  menuOpen,
  onMenuChange,
  searchOpen,
  onSearchChange,
  theme,
  onThemeToggle,
  entitlements,
  onCreate,
}: {
  sections: Section[];
  location: string;
  financeAllowed: boolean;
  onNavigate: (route: string) => void;
  menuOpen: boolean;
  onMenuChange: (open: boolean) => void;
  searchOpen: boolean;
  onSearchChange: (open: boolean) => void;
  theme: string;
  onThemeToggle: () => void;
  entitlements?: TenantEntitlements | null;
  /** Abre o Criar universal; ausente quando o perfil não pode criar nada. */
  onCreate?: () => void;
}) {
  const premiumSkin = isPremiumSkinEnabled();
  const [menuQuery, setMenuQuery] = useState("");
  // Por empresa e usuário, neste navegador: o layout é remontado a cada rota e perdia os favoritos.
  const [savedFavorites, setSavedFavorites] = useOperationalMemoryState<string[]>("nexo.menu.favorites.v1", []);
  const [collapsedGroups, setCollapsedGroups] = useOperationalMemoryState<string[]>("nexo.menu.collapsed.v1", []);
  const [searchViewport, setSearchViewport] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    if (!searchOpen) return;
    const viewport = window.visualViewport;
    const update = () => setSearchViewport({
      top: viewport?.offsetTop ?? 0,
      height: viewport?.height ?? window.innerHeight,
    });
    update();
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [searchOpen]);

  const ids = mobileTabIds({ premium: premiumSkin, financeAllowed });
  const tabs = ids.flatMap(id =>
    sections.flatMap(section => section.items).filter(item => item.id === id)
  );
  const active = (item: Item) =>
    location === item.route ||
    location.startsWith(item.route + "/") ||
    (item.id === "appointments" && location === "/calendar") ||
    (item.id === "finances" && isFinanceAreaRoute(location));
  const moreActive = !tabs.some(active);
  const menuItems = sections.flatMap(section => section.items);
  const query = menuQuery.trim().toLocaleLowerCase("pt-BR");
  const matches = (item: Item) => item.label.toLocaleLowerCase("pt-BR").includes(query);
  const savedItems = visibleFavorites(savedFavorites, menuItems);
  const favorites = savedItems.map(item => item.id);
  const toggleFavorite = (id: string) => setSavedFavorites(previous => toggleFavoriteId(previous, id));
  const isCollapsed = (id: string) => Array.isArray(collapsedGroups) && collapsedGroups.includes(id);
  const billingItem = menuItems.find(item => item.id === "billing");
  const renderFavorite = (item: Item) => (
    <button key={item.id} type="button" {...navigationCommercialAttributes(item.commercial)} aria-current={active(item) ? "page" : undefined} onClick={() => onNavigate(item.route)} className="flex min-h-20 min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-1.5 py-2 text-center text-xs font-medium leading-tight aria-[current=page]:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
      <item.icon className="size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
      <span className="w-full min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
    </button>
  );
  const renderMenuItem = (item: Item) => (
    <div key={item.id} className={`flex items-center gap-1 rounded-lg border ${active(item) ? "border-[var(--accent-primary)] bg-[var(--accent-soft)]" : "border-transparent"}`}>
      <button type="button" {...navigationCommercialAttributes(item.commercial)} aria-current={active(item) ? "page" : undefined} onClick={() => onNavigate(item.route)} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-[var(--accent-soft)]">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] text-[var(--nx-brand-text,var(--accent-primary))]"><item.icon className="size-4" /></span>
        <span className="min-w-0 flex-1 break-words">{item.label}{active(item) ? <span className="block text-xs text-[var(--text-secondary)]">Página atual</span> : null}</span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" />
      </button>
      {item.id !== "dashboard" ? <button type="button" aria-label={`${favorites.includes(item.id) ? "Remover dos" : "Adicionar aos"} favoritos: ${item.label}`} aria-pressed={favorites.includes(item.id)} onClick={() => toggleFavorite(item.id)} className="grid size-11 shrink-0 place-items-center text-[var(--nx-brand-text,var(--accent-primary))]"><Star className="size-4" fill={favorites.includes(item.id) ? "currentColor" : "none"} /></button> : null}
    </div>
  );
  return (
    <>
      <nav
        aria-label="Navegação principal no celular"
        className="mobile-app-nav"
      >
        {tabs.map(item => {
          const Icon = item.id === "dashboard" ? House : item.icon;
          const label = MOBILE_TAB_LABELS[item.id] ?? item.label;
          return (
            <button
              key={item.id}
              type="button"
              {...navigationCommercialAttributes(item.commercial)}
              onClick={() => onNavigate(item.route)}
              aria-current={active(item) ? "page" : undefined}
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          aria-current={moreActive ? "page" : undefined}
          onClick={() => onMenuChange(true)}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
        >
          <Menu className="h-5 w-5" />
          <span>{premiumSkin ? "Menu" : "Mais"}</span>
        </button>
      </nav>
      <Dialog open={menuOpen} onOpenChange={onMenuChange}>
        <DialogContent className="mobile-navigation-dialog max-h-[80dvh] overflow-y-auto bg-[var(--app-overlay-surface,#152036)] text-[var(--app-overlay-text,#f0f4ff)]">
          <DialogHeader>
            <DialogTitle>{premiumSkin ? "Menu" : "Mais opções"}</DialogTitle>
          </DialogHeader>
          {premiumSkin ? <>
            <label className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3"><Search aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" /><input aria-label="Encontrar módulo" placeholder="Encontrar módulo ou função..." value={menuQuery} onChange={event => setMenuQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
            <nav aria-label="Todas as áreas" className="space-y-3">
              {!query && onCreate ? <button type="button" aria-haspopup="dialog" onClick={onCreate} className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 text-left text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><Plus aria-hidden="true" className="size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />Criar</button> : null}
              {!query ? <section aria-labelledby="menu-favorites"><h2 id="menu-favorites" className="mb-1 px-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Favoritos</h2>{savedItems.length > 0 ? <div className="grid grid-cols-3 gap-2">{savedItems.map(renderFavorite)}</div> : <p className="px-2 pb-1 text-xs text-[var(--text-secondary)]">Toque na estrela de uma área para deixá-la aqui.</p>}</section> : null}
              {sections.map(section => {
                const items = section.items.filter(matches);
                if (!items.length) return null;
                const expanded = Boolean(query) || !isCollapsed(section.id);
                return <section key={section.id} className="border-b border-[var(--border-subtle)] pb-2"><button type="button" aria-expanded={expanded} onClick={() => setCollapsedGroups(previous => toggleFavoriteId(previous, section.id))} className="flex min-h-11 w-full items-center justify-between px-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">{section.label}<ChevronDown aria-hidden="true" className={`size-4 ${expanded ? "" : "-rotate-90"}`} /></button>{expanded ? items.map(item => renderMenuItem(item)) : null}</section>;
              })}
              {query && !menuItems.some(matches) ? <p className="py-4 text-center text-sm text-[var(--text-secondary)]">Nenhuma área encontrada.</p> : null}
            </nav>
            {!query && billingItem ? <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3"><p className="text-sm font-semibold">{entitlements?.plan.name ?? "Módulos e assinatura"}</p>{entitlements ? <p className="mt-1 text-xs text-[var(--text-secondary)]">{entitlements.modules.filter(module => module.granted).length} de {entitlements.modules.length} módulos concedidos</p> : null}<button type="button" {...navigationCommercialAttributes(billingItem.commercial)} onClick={() => onNavigate(billingItem.route)} className="mt-2 min-h-11 text-sm font-medium text-[var(--nx-brand-text,var(--accent-primary))]">Gerenciar meu plano →</button></div> : null}
          </> : <nav aria-label="Todas as áreas" className="space-y-4">
            {sections.map(section => (
              <section key={section.id}>
                <h2 className="mb-1 text-xs font-semibold text-[var(--text-muted)]">
                  {section.label}
                </h2>
                <div className="grid grid-cols-2 gap-1">
                  {section.items.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      {...navigationCommercialAttributes(item.commercial)}
                      className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-[var(--accent-soft)]"
                      onClick={() => onNavigate(item.route)}
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      <span className="break-words">{item.label}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </nav>}
          <button
            type="button"
            className="min-h-11 text-left text-sm"
            onClick={onThemeToggle}
          >
            {theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
          </button>
        </DialogContent>
      </Dialog>
      <Dialog open={searchOpen} onOpenChange={onSearchChange}>
        <DialogContent
          className="mobile-navigation-dialog flex flex-col translate-y-0 overflow-hidden bg-[var(--app-overlay-surface,#152036)] text-[var(--app-overlay-text,#f0f4ff)]"
          style={{
            top: `calc(${(searchViewport?.top ?? 0) + 12}px + env(safe-area-inset-top, 0px))`,
            maxHeight: `calc(${searchViewport ? `${Math.max(0, searchViewport.height - 24)}px` : "100dvh - 24px"} - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))`,
          }}
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>Buscar</DialogTitle>
          </DialogHeader>
          <GlobalSearch compact onNavigate={() => onSearchChange(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
