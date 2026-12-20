import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Menu, X } from "lucide-react";
import { BrandSignature } from "@/components/BrandSignature";
import { NexoSymbol } from "@/components/NexoSymbol";
import "../pages/website-v2.css";

type MarketingLayoutProps = {
  children: ReactNode;
  /** "home" aplica o fundo contínuo e o motion exclusivos da landing pública (`/`). */
  variant?: "default" | "home";
};

const headerLinks = [
  { label: "Início", href: "/" },
  { label: "Produto", href: "/produto" },
  { label: "Funcionalidades", href: "/funcionalidades" },
  { label: "Preços", href: "/precos" },
  { label: "Contato", href: "/contato" },
];

const footerGroups = [
  {
    title: "Navegação",
    links: [
      { label: "Início", href: "/" },
      { label: "Produto", href: "/produto" },
      { label: "Funcionalidades", href: "/funcionalidades" },
      { label: "Preços", href: "/precos" },
      { label: "Entrar", href: "/login" },
    ],
  },
  {
    title: "Empresa",
    links: [
      { label: "Sobre", href: "/sobre" },
      { label: "Contato", href: "/contato" },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacidade", href: "/privacidade" },
      { label: "Termos", href: "/termos" },
    ],
  },
];

const institutionalNotes = [
  "CNPJ em processo de formalização comercial nesta fase de lançamento assistido.",
  "Políticas públicas de privacidade e termos atualizadas para referência contratual.",
  "Atendimento comercial e suporte institucional em dias úteis, horário BRT.",
];

export function MarketingLayout({ children, variant = "default" }: MarketingLayoutProps) {
  const [location, navigate] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuButton = useRef<HTMLButtonElement>(null);
  const year = useMemo(() => new Date().getFullYear(), []);

  if (import.meta.env.DEV) {
    // eslint-disable-next-line no-console
    console.info("[LAYOUT] MarketingLayout mounted", {
      at: new Date().toISOString(),
      pathname: location,
      hasChildren: Boolean(children),
    });
  }

  const closeMobileMenu = () => setMobileMenuOpen(false);

  return (
    <div className={`nexo-public landing-root min-h-screen${variant === "home" ? " landing-home" : " website-v2"}`}>
      <a
        href="#public-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-white dark:focus:bg-zinc-900 focus:px-4 focus:py-3 focus:text-slate-900 dark:focus:text-zinc-100 focus:outline-2 focus:outline-orange-700"
      >
        Pular para o conteúdo
      </a>
      <header
        className="marketing-header sticky top-0 z-50 border-b border-[var(--border-subtle)] bg-[#f8f9fb]/95 dark:bg-zinc-950/95 backdrop-blur-sm"
        onKeyDown={event => {
          if (event.key !== "Escape" || !mobileMenuOpen) return;
          closeMobileMenu();
          mobileMenuButton.current?.focus();
        }}
      >
        <div className="container flex h-16 items-center justify-between gap-4 lg:h-20">
          <button
            type="button"
            onClick={() => {
              navigate("/");
              closeMobileMenu();
            }}
            className="flex items-center gap-3"
            aria-label="Ir para página inicial"
          >
            <BrandSignature
              animated
              className="[&>div:nth-child(2)>p:first-child]:text-slate-900 dark:[&>div:nth-child(2)>p:first-child]:text-zinc-100 [&>div:nth-child(2)>p:last-child]:hidden"
              subtitle=""
            />
          </button>

          <nav className="marketing-nav hidden items-center gap-6 lg:flex" aria-label="Menu principal">
            {headerLinks.map(item => (
              <Link
                key={item.label}
                href={item.href}
                aria-current={location === item.href ? "page" : undefined}
                className={`rounded-md px-2 py-2 text-sm font-medium transition-colors hover:text-slate-900 dark:hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 ${location === item.href ? "bg-slate-200/65 dark:bg-zinc-700/65 text-slate-900 dark:text-zinc-100" : "text-slate-600 dark:text-zinc-300"}`}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="hidden items-center gap-3 lg:flex">
            <Link href="/login" className="rounded-xl px-4 py-2 text-sm font-medium text-slate-700 dark:text-zinc-200 transition hover:bg-slate-100 dark:hover:bg-zinc-800">
              Entrar
            </Link>
            <Link href="/register" className="rounded-xl bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(236,110,47,0.3)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700">
              Começar agora
            </Link>
          </div>

          <button
            type="button"
            ref={mobileMenuButton}
            className="inline-flex size-11 items-center justify-center rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 lg:hidden"
            onClick={() => setMobileMenuOpen(prev => !prev)}
            aria-label={mobileMenuOpen ? "Fechar menu" : "Abrir menu"}
            aria-expanded={mobileMenuOpen}
            aria-controls="public-mobile-menu"
          >
            {mobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>

        <div
          id="public-mobile-menu"
          hidden={!mobileMenuOpen}
          className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 lg:hidden"
        >
          <nav className="container flex flex-col gap-1 py-3" aria-label="Menu mobile">
            {headerLinks.map(item => (
              <Link
                key={item.label}
                href={item.href}
                onClick={closeMobileMenu}
                aria-current={location === item.href ? "page" : undefined}
                className="flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-slate-700 dark:text-zinc-200 transition-colors hover:bg-slate-100 dark:hover:bg-zinc-800 aria-[current=page]:bg-slate-100 aria-[current=page]:text-slate-900 dark:aria-[current=page]:bg-zinc-800 dark:aria-[current=page]:text-zinc-100"
              >
                {item.label}
              </Link>
            ))}
            <Link
              href="/login"
              onClick={closeMobileMenu}
              className="mt-2 flex min-h-11 items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-700 px-3 text-sm font-medium text-slate-700 dark:text-zinc-200"
            >
              Entrar
            </Link>
            <Link
              href="/register"
              onClick={closeMobileMenu}
              className="flex min-h-11 items-center justify-center rounded-lg bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] px-3 text-sm font-semibold text-white hover:brightness-110"
            >
              Começar agora
            </Link>
          </nav>
        </div>
      </header>

      <main id="public-main" tabIndex={-1} className="scroll-mt-20 lg:scroll-mt-24">
        {children}
      </main>

      <footer className="marketing-footer bg-white dark:bg-zinc-900 py-12">
        <div className="container">
          <div className="grid gap-8 border-b border-slate-200 dark:border-zinc-700 pb-8 lg:grid-cols-[1.3fr_1fr_1fr_1fr]">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="grid h-10 w-10 shrink-0 place-content-center rounded-xl bg-[#120A04]">
                  <NexoSymbol className="h-[22px] w-[26px]" />
                </div>
                <p className="text-lg font-semibold text-slate-900 dark:text-zinc-100">
                  Nexo<span className="bg-gradient-to-r from-[#F0953D] to-[#EC6E2F] bg-clip-text text-transparent">Gestão</span>
                </p>
              </div>
              <p className="text-sm font-medium text-slate-900 dark:text-zinc-100">Tudo conectado. Tudo sob controle.</p>
              <p className="text-sm text-slate-600 dark:text-zinc-300">Plataforma operacional para empresas de serviço: atendimento, execução, cobrança e controle no mesmo fluxo.</p>
              <ul className="space-y-2 text-xs text-slate-500 dark:text-zinc-400">
                {institutionalNotes.map(note => (
                  <li key={note}>• {note}</li>
                ))}
              </ul>
            </div>

            {footerGroups.map(group => (
              <div key={group.title}>
                <p className="font-semibold text-slate-900 dark:text-zinc-100">{group.title}</p>
                <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-zinc-300">
                  {group.links.map(link => (
                    <li key={link.label}>
                      <Link href={link.href} className="transition hover:text-slate-900 dark:hover:text-zinc-100">
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-col items-center justify-between gap-3 text-sm text-slate-500 dark:text-zinc-400 sm:flex-row">
            <p>© {year} NexoGestão. Todos os direitos reservados.</p>
            <Link href="/contato" className="inline-flex min-h-8 items-center transition hover:text-slate-900 dark:hover:text-zinc-100">
              Fale com a gente
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
