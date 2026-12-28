import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// F2 · Lote 3 — primeira utilização e ajustes responsivos (verificação no código; o
// comportamento visual é validado no Chromium da pilha descartável).
const read = (path: string) => readFileSync(`client/src/${path}`, "utf8");

describe("F2 · Lote 3 — celular em paisagem e textos estreitos", () => {
  it("decide o celular por largura OU tela baixa com toque, no hook e no CSS", () => {
    const hook = read("hooks/useMobile.tsx");
    const css = read("index.css");
    const query = "(max-width: 767px), (pointer: coarse) and (max-height: 500px) and (max-width: 1023px)";
    expect(hook).toContain(`"${query}"`);
    expect(hook).toContain("window.matchMedia(MOBILE_SHELL_MEDIA)");
    // A casca (cabeçalho, barra inferior, avisos, Luma) usa o mesmo critério.
    expect(css.split(`@media ${query}`).length - 1).toBeGreaterThanOrEqual(6);
    expect(css).toContain("@media (pointer: coarse) and (max-height: 500px) and (max-width: 1023px)");
  });

  it("não parte palavras nos rótulos dos cartões de indicador", () => {
    const card = read("components/nexo-ui/MetricCard.tsx");
    expect(card).not.toContain("[overflow-wrap:anywhere]");
    expect(card).toContain("max-[379px]:flex-col");
    expect(card).toContain("[overflow-wrap:break-word] [hyphens:auto]");
  });

  it("atalhos (ActionTile) também não partem palavra em 320 px", () => {
    const tile = read("components/nexo-ui/ActionTile.tsx");
    expect(tile).not.toContain("min-w-0 flex-1 break-words");
    expect(tile).toContain("[overflow-wrap:break-word] [hyphens:auto]");
    expect(tile).toContain("flex-col items-center justify-center");
    expect(tile).not.toContain("compact =");
  });
});

describe("F2 · Lote 3 — primeira utilização", () => {
  it("O.S.: primeira vez ≠ filtro; ação real só para quem cria", () => {
    const page = read("pages/ServiceOrdersPage.tsx");
    expect(page).toContain('data-empty-cta="order"');
    expect(page).toMatch(/canCreateOrder && enrichedOrders\.length === 0\s*\n\s*\? <Button[^>]*data-empty-cta="order"[^>]*onClick=\{event => \{ createTriggerRef\.current = event\.currentTarget; setOpenCreate\(true\); \}\}/);
    expect(page).toContain("Seu perfil consulta as O.S., mas a criação fica com quem tem permissão");
  });

  it("Catálogo, Financeiro e Pedidos de venda distinguem vazio de filtro e abrem o cadastro certo", () => {
    const catalog = read("pages/ServiceCatalogPage.tsx");
    expect(catalog).toContain('search.trim() || state !== "active" ? (');
    expect(catalog).toMatch(/action=\{manage \? <Button[^>]*data-empty-cta="service"[^>]*onClick=\{\(\) => begin\(null\)\}/);
    const finance = read("pages/FinancesPage.tsx");
    expect(finance).toContain('charges.length === 0 && !search.trim() && status === "all" && !customerId ? (');
    expect(finance).toContain('action={newChargeAction("min-h-11")}');
    const sales = read("pages/CommercePages.tsx");
    expect(sales).toMatch(/data-empty-cta="sales-order" onClick=\{\(\) => form\.start\(\)\}/);
    expect(sales).toContain("Nenhum pedido nesta situação");
  });

  it("Dashboard: cabeçalho aprovado, sem faixa Hoje e sem consulta nova", () => {
    const center = read("components/dashboard/DashboardCommandCenter.tsx");
    const page = read("pages/ExecutiveDashboard.tsx");
    expect(center).not.toContain("nexo-dash-hero");
    expect(center).not.toContain("TodayStrip");
    expect(page).not.toContain("todayItems");
    expect(center).toContain("nexo-dashboard-greeting");
    expect(center).toContain("font-normal text-[var(--text-secondary)]");
    expect(page).toContain("dateLabel={isAuthenticated ? dateLabel : undefined}");
    expect(page).toContain('allowedRoute("/finances") && unchargedCount !== null && unchargedCount > 0');
    expect(page.match(/trpc\.[a-zA-Z.]+\.useQuery\(/g)?.length).toBe(7);
  });

  it("Dashboard: colunas independentes e ações sem duplicação", () => {
    const center = read("components/dashboard/DashboardCommandCenter.tsx");
    const css = read("index.css");
    const panel = read("components/AssistantEntryPanel.tsx");
    expect(center).toContain('data-dashboard-column="summary"');
    expect(center).toContain('data-dashboard-column="operation"');
    expect(css).toContain("@container dashboard-workspace (min-width: 800px)");
    expect(css).toContain("grid-template-columns: minmax(0, 1.22fr) minmax(0, 1fr)");
    expect(css).toContain("nexo-dashboard-stack { display: flex;");
    // The secondary list stays with performance; overview is after BOTH columns.
    const summaryIndex = center.indexOf('data-dashboard-column="summary"');
    const secondaryIndex = center.indexOf('className="nexo-dashboard-secondary');
    const operationIndex = center.indexOf('data-dashboard-column="operation"');
    const overviewIndex = center.indexOf('className="nexo-dashboard-overview');
    expect(secondaryIndex).toBeGreaterThan(summaryIndex);
    expect(operationIndex).toBeGreaterThan(secondaryIndex);
    expect(overviewIndex).toBeGreaterThan(operationIndex);
    expect(center).toContain('</div>\n      {overview ?');
    expect(css).not.toContain(".nexo-dashboard-overview { order:");
    expect(css).toContain(".nexo-dashboard-secondary { order: 4; }");
    expect(center).toContain("!assistant && !empty && actions.length");
    expect(panel).not.toContain("mt-4 hidden lg:block");
    expect(panel).toContain('<Link href="/luma"');
    expect(panel).toContain("{chat ?? (");
  });

  it("Desempenho compacta o gráfico quando não há pagamentos (zero real), mantendo o erro separado", () => {
    const card = read("components/dashboard/PerformanceCard.tsx");
    expect(card).toContain('data-performance="empty"');
    expect(card).toContain("data.current.payments === 0 && data.current.totalCents === 0 && data.previous.totalCents === 0");
    expect(card.indexOf('kind="error"')).toBeLessThan(card.indexOf('data-performance="empty"'));
    expect(card).toContain('plotClassName="h-28 sm:h-32"');
    expect(card).toContain("formatValue={value => currency.format(value)}");
    expect(card).toContain("data.changePct === null ? (");
  });

  it("Atividade: cabeçalho padrão, estado vazio único e dica contextual", () => {
    const page = read("pages/ActivityPage.tsx");
    expect(page).toContain('<ModuleBanner title="Atividade"');
    expect(page).toContain('data-activity-empty="all"');
    expect(page).toContain("!alertsQuery.isError && groups.length === 0");
    expect(page).toContain('aria-describedby="activity-read-hint"');
    expect(page).toContain("feed && feed.unreadCount > 0 ? <p id=\"activity-read-hint\"");
  });
});
