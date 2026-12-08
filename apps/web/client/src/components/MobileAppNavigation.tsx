import { useEffect, useState, type ComponentType } from "react";
import { House, Menu } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { GlobalSearch } from "@/components/GlobalSearch";
import {
  navigationCommercialAttributes,
  type NavigationCommercialInfo,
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
}) {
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

  const ids = [
    "dashboard",
    "appointments",
    "customers",
    financeAllowed ? "finances" : "service-orders",
  ];
  const tabs = ids.flatMap(id =>
    sections.flatMap(section => section.items).filter(item => item.id === id)
  );
  const active = (item: Item) =>
    location === item.route ||
    location.startsWith(item.route + "/") ||
    (item.id === "appointments" && location === "/calendar");
  const moreActive = !tabs.some(active);
  return (
    <>
      <nav
        aria-label="Navegação principal no celular"
        className="mobile-app-nav"
      >
        {tabs.map(item => {
          const Icon = item.id === "dashboard" ? House : item.icon;
          const label =
            item.id === "dashboard"
              ? "Início"
              : item.id === "appointments"
                ? "Agenda"
                : item.id === "service-orders"
                  ? "O.S."
                  : item.label;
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
          <span>Mais</span>
        </button>
      </nav>
      <Dialog open={menuOpen} onOpenChange={onMenuChange}>
        <DialogContent className="mobile-navigation-dialog max-h-[80dvh] overflow-y-auto bg-[var(--app-overlay-surface,#152036)] text-[var(--app-overlay-text,#f0f4ff)]">
          <DialogHeader>
            <DialogTitle>Mais opções</DialogTitle>
          </DialogHeader>
          <nav aria-label="Todas as áreas" className="space-y-4">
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
          </nav>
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
