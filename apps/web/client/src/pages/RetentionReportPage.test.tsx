import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const category = { key: "timeline", group: "Histórico e auditoria", label: "Histórico operacional (detalhe)", total: 1500, eligible: 12, rule: "Mais de 24 meses", action: "AGREGAR" };
vi.mock("@/lib/trpc", () => ({
  trpc: { settings: { retentionReport: { useQuery: () => ({
    isLoading: false, isError: false, isFetching: false, refetch: () => {},
    data: {
      evaluatedAt: "2026-12-27T12:00:00.000Z", readOnly: true, status: "PROPOSTA", notice: "Somente leitura.", totals: { records: 1520, eligible: 12 },
      categories: [category, { ...category, key: "timeline-state", label: "Eventos que o sistema ainda consulta", total: 20, eligible: null, action: "MANTER" }],
      planWindows: [{ plan: "Free", days: 7, outside: 1400 }],
    },
  }) } } },
}));

import RetentionReportPage from "./RetentionReportPage";

it("separa o que não vence por idade e apresenta a simulação por plano como hipótese", () => {
  const html = renderToStaticMarkup(<RetentionReportPage />).replace(/<[^>]+>/g, "");
  expect(html).toContain("1.500 · 12 elegíveis");
  expect(html).toContain("20 · não vence por idade");
  expect(html).toContain("Free, 7 dias1.400");
  expect(html).toContain("nenhuma janela está em vigor");
});
