import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MobileHome } from "./MobileHome";
const base = {
  role: "ADMIN" as const,
  name: "Ana Silva",
  summary: [],
  empty: false,
  loading: false,
  failed: false,
  partial: false,
  onRetry: () => {},
  navigate: () => {},
};
describe("mobile home presentation", () => {
  it("offers creation shortcuts only for permitted roles", () => {
    expect(renderToStaticMarkup(<MobileHome {...base} />)).toContain("Cobrar");
    const staff = renderToStaticMarkup(<MobileHome {...base} role="STAFF" />);
    expect(staff).toContain("Nova O.S.");
    expect(staff).not.toContain("Cobrar");
    expect(
      renderToStaticMarkup(<MobileHome {...base} role="VIEWER" />)
    ).not.toContain('aria-label="Ações rápidas"');
  });
  it("announces when the operation is unavailable", () => {
    expect(renderToStaticMarkup(<MobileHome {...base} failed />)).toContain(
      "Não foi possível atualizar a operação"
    );
  });
  it("preserves zero and announces partial source failures", () => {
    const html = renderToStaticMarkup(
      <MobileHome
        {...base}
        partial
        summary={[
          { label: "O.S. em aberto", value: "0", path: "/service-orders" },
        ]}
      />
    );
    expect(html).toContain(">0</strong>");
    expect(html).toContain("Algumas informações estão indisponíveis");
  });
  it("shows the summary before shortcuts without the retired operational panels", () => {
    const html = renderToStaticMarkup(
      <MobileHome
        {...base}
        summary={[{ label: "O.S. em aberto", value: "2", path: "/service-orders" }]}
      />
    );
    expect(html).not.toContain("Próxima melhor ação");
    expect(html).not.toContain("Atenção imediata");
    expect(html).not.toContain("Próximo atendimento");
    expect(html).not.toContain("Mais áreas da operação");
    const summary = html.indexOf('aria-label="Resumo da operação"');
    const shortcuts = html.indexOf('aria-label="Ações rápidas"');
    expect(summary).toBeGreaterThanOrEqual(0);
    expect(shortcuts).toBeGreaterThan(summary);
  });
  it("keeps the real KPI values and accessible routes in the compact mobile layout", () => {
    const html = renderToStaticMarkup(<MobileHome {...base} summary={[
      { label: "Recebido na semana", value: "R$ 0,00", path: "/finances", trend: -100 },
      { label: "O.S. em aberto", value: "2", path: "/service-orders" },
      { label: "Caixa em risco", value: "R$ 20,00", path: "/finances?status=overdue" },
    ]} />);
    expect(html).toContain("R$ 0,00");
    expect(html).toContain("R$ 20,00");
    expect(html).toContain("100%");
    expect(html).toContain("O.S. em aberto");
    expect(html).toContain("Caixa em risco");
  });

});
