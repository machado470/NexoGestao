import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Source-level guardrails for the main navigation accessibility (NEXO-009).
// The project has no DOM test environment; behaviour is validated in Chromium.
describe("MainLayout navigation accessibility guardrails", () => {
  const source = readFileSync("client/src/components/MainLayout.tsx", "utf8");

  it("renders a skip link to the main content before the navigation", () => {
    const skipLink = source.indexOf("Pular para o conteúdo");
    expect(skipLink).toBeGreaterThan(-1);
    expect(source).toContain("href={`#${MAIN_CONTENT_ID}`}");
    expect(skipLink).toBeLessThan(source.indexOf("<aside"));
    expect(skipLink).toBeLessThan(source.indexOf("<header"));
  });

  it("lets the main landmark receive focus from the skip link", () => {
    expect(source).toMatch(/<main\s+id=\{MAIN_CONTENT_ID\}\s+tabIndex=\{-1\}/);
  });

  it("names the sidebar navigation and wires the toggle to it", () => {
    expect(source).toMatch(/<nav\s+id=\{SIDEBAR_NAV_ID\}\s+aria-label="Navegação principal"/);
    expect(source).toContain("{...resolveSidebarToggleA11y(sidebarCollapsed)}");
  });

  it("gives the logo button an accessible name even when collapsed", () => {
    expect(source).toContain('aria-label="NexoGestão, ir para o Dashboard"');
  });

  it("keeps the overlay backdrop out of the keyboard and screen reader flow", () => {
    expect(source).toMatch(
      /<button\s+type="button"\s+tabIndex=\{-1\}\s+aria-hidden="true"\s+className="fixed inset-0 z-30/
    );
  });
  it("keeps the premium mobile dashboard header as one row (menu, search, notifications, profile) with the greeting in the page", () => {
    const css = readFileSync("client/src/index.css", "utf8");
    const home = readFileSync("client/src/components/dashboard/DashboardCommandCenter.tsx", "utf8");
    expect(source).toContain('data-dashboard-mobile={dashboardMobile || undefined}');
    expect(source).toContain("nexo-dashboard-search");
    expect(source).toContain('aria-label="Abrir menu"');
    expect(source).toContain('aria-label="Notificações"');
    expect(source).toContain('aria-label="Minha conta"');
    // V5: in the Premium skin the account control is the round avatar + floating ProfileMenu (never shifts the header).
    expect(source).toContain("<ProfileMenu");
    expect(readFileSync("client/src/components/nexo-ui/ProfileMenu.tsx", "utf8")).toContain('className="nexo-profile-trigger grid size-11 shrink-0 place-items-center rounded-full');
    // Dashboard Original: the greeting scrolls with the page instead of growing the sticky header.
    expect(source).not.toContain("nexo-dashboard-greeting");
    expect(home).toContain("nexo-dashboard-greeting");
    expect(css).toMatch(/\.nexo-topbar\[data-dashboard-mobile="true"\]\s*\{[^}]*flex-direction:\s*row;/);
    expect(css).toMatch(/\.nexo-topbar\[data-dashboard-mobile="true"\] \.nexo-topbar-grid\s*\{[^}]*width:\s*100%;/);
    expect(css).toMatch(/\.nexo-topbar\[data-dashboard-mobile="true"\] \.nexo-dashboard-search\s*\{[^}]*min-width:\s*0;/);
    expect(css).toMatch(/\.nexo-topbar\[data-dashboard-mobile="true"\] \.nexo-dashboard-icon-control\s*\{[^}]*width:\s*44px;/);
  });
});
