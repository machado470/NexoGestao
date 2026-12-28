import { useEffect, useState, type ComponentType } from "react";
import { ArrowLeft, ArrowRight, Check, House, Menu, Moon, Search, SlidersHorizontal, Sun } from "lucide-react";
import { LumaLogo } from "@/components/luma/LumaLogo";
import { isPremiumSkinEnabled } from "@/theme/premium/flag";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isMenuItemActive, type NavigationDestination } from "@/lib/navigation-areas";
import { pageLabel, plainText } from "@/lib/search-destinations";
import { GlobalSearch } from "@/components/GlobalSearch";
import { useOperationalMemoryState } from "@/hooks/useOperationalMemory";
import { MOBILE_TAB_LABELS, mobileTabIds, moveMenuItem, orderedMenuItems } from "@/lib/mobile-tabs";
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
  /** Páginas internas da área que a pessoa pode abrir. */
  destinations?: readonly NavigationDestination[];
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
}) {
  const premiumSkin = isPremiumSkinEnabled();
  const [menuQuery, setMenuQuery] = useState("");
  // Reaproveita a preferência por empresa/usuário: os antigos favoritos aparecem primeiro, sem duplicar cartões.
  const [savedOrder, setSavedOrder] = useOperationalMemoryState<string[]>("nexo.menu.favorites.v1", []);
  const [editingOrder, setEditingOrder] = useState(false);
  useEffect(() => {
    if (!menuOpen) { setMenuQuery(""); setEditingOrder(false); }
  }, [menuOpen]);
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
  const active = (item: Item) => isMenuItemActive(location, item);
  const moreActive = !tabs.some(active);
  const menuItems = sections.flatMap(section => section.items);
  const query = plainText(menuQuery);
  const matches = (item: Item) => plainText(item.label).includes(query);
  const orderedItems = orderedMenuItems(savedOrder, menuItems);
  // Na busca, as páginas internas aparecem com o nome completo ao lado da área que as reúne.
  const searchableItems = orderedItems.flatMap(item => [
    item,
    ...(item.destinations ?? [])
      .map((page): Item => ({ id: `page-${page.id}`, label: pageLabel(page.route) ?? page.label, route: page.route, icon: page.icon }))
      .filter(page => page.label !== item.label),
  ]);
  const filteredItems = query ? searchableItems.filter(matches) : orderedItems;
  const renderTile = (item: Item, index: number) => {
    const Icon = item.id === "luma" ? LumaLogo : item.icon;
    return (
      <div key={item.id} className="flex min-w-0 flex-col">
        <button
          type="button"
          {...navigationCommercialAttributes(item.commercial)}
          aria-current={active(item) ? "page" : undefined}
          onClick={() => onNavigate(item.route)}
          className="nexo-menu-tile flex min-h-[84px] w-full min-w-0 flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-1.5 py-3 text-center text-xs font-medium leading-tight aria-[current=page]:border-[var(--accent-primary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
        >
          <Icon className="size-5 shrink-0 text-[var(--nx-brand-text,var(--accent-primary))]" />
          <span className="w-full min-w-0 [overflow-wrap:anywhere]">{item.label}</span>
          {item.destinations?.some(page => page.id === "billing") && entitlements?.plan.name ? (
            <span className="w-full min-w-0 text-[11px] text-[var(--text-secondary)] [overflow-wrap:anywhere]">{entitlements.plan.name}</span>
          ) : null}
        </button>
        {editingOrder && !query ? (
          <div className="mt-1 grid grid-cols-2 gap-1">
            <button type="button" aria-label={`Mover ${item.label} para antes`} disabled={index === 0} onClick={() => setSavedOrder(previous => moveMenuItem(previous, menuItems, item.id, -1))} className="grid min-h-11 min-w-0 place-items-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><ArrowLeft aria-hidden="true" className="size-4" /></button>
            <button type="button" aria-label={`Mover ${item.label} para depois`} disabled={index === orderedItems.length - 1} onClick={() => setSavedOrder(previous => moveMenuItem(previous, menuItems, item.id, 1))} className="grid min-h-11 min-w-0 place-items-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-[var(--ring)]"><ArrowRight aria-hidden="true" className="size-4" /></button>
          </div>
        ) : null}
      </div>
    );
  };
  return (
    <>
      <nav
        aria-label="Navegação principal no celular"
        className="mobile-app-nav"
      >
        {tabs.map(item => {
          const Icon = item.id === "dashboard" ? House : item.id === "luma" ? LumaLogo : item.icon;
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
            <label className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3"><Search aria-hidden="true" className="size-4 shrink-0 text-[var(--text-muted)]" /><input aria-label="Encontrar módulo" placeholder="Encontrar módulo ou função..." value={menuQuery} onChange={event => setMenuQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm" /></label>
            {!query ? <button type="button" aria-pressed={editingOrder} onClick={() => setEditingOrder(value => !value)} className="inline-flex min-h-11 w-fit items-center gap-2 rounded-lg px-1 text-xs font-medium text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]">
              {editingOrder ? <Check aria-hidden="true" className="size-4 text-[var(--nx-brand-text,var(--accent-primary))]" /> : <SlidersHorizontal aria-hidden="true" className="size-4" />}
              {editingOrder ? "Concluir organização" : "Organizar menu"}
            </button> : null}
            <nav aria-label="Todas as áreas" className="grid grid-cols-3 items-stretch gap-2" data-menu-grid="premium">
              {filteredItems.map(renderTile)}
            </nav>
            {query && !filteredItems.length ? <p className="py-4 text-center text-sm text-[var(--text-secondary)]">Nenhuma área encontrada.</p> : null}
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
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-1 text-left text-sm text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
            onClick={onThemeToggle}
          >
            {theme === "dark" ? <Sun aria-hidden="true" className="size-4" /> : <Moon aria-hidden="true" className="size-4" />}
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
