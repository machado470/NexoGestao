import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ platform: false, storageError: false, policies: [] as unknown[], platformQuery: vi.fn() }));
const category = { key: "timeline", group: "Histórico e auditoria", label: "Histórico operacional (detalhe)", total: 1500, eligible: 12, rule: "Mais de 24 meses", action: "AGREGAR" };
const ready = { isLoading: false, isError: false, isFetching: false, refetch: () => {} };
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ settings: { platformStorage: { invalidate: () => {} } } }),
    settings: {
      storage: { useQuery: () => state.storageError ? { ...ready, isError: true, data: undefined } : ({ ...ready, data: {
        evaluatedAt: "2026-12-27T12:00:00.000Z", readOnly: true, platform: state.platform, totals: { rows: 1520, bytes: 3_250_586 },
        tables: [{ key: "TimelineEvent", label: "Histórico (Timeline)", rows: 1500, bytes: 3_145_728 }, { key: "Payment", label: "Pagamentos", rows: 20, bytes: null }, { key: "Charge", label: "Cobranças", rows: 0, bytes: 0 }],
        growth: [{ from: "2026-12-20T12:00:00.000Z", events: 40 }],
        alerts: [{ severity: "warning", title: "Nenhuma cópia conferida registrada", description: "Sem registro." }],
        archives: [{ category: "timeline", fromAt: "2025-01-01T00:00:00.000Z", toAt: "2025-02-01T00:00:00.000Z", records: 7, bytes: 2048, verifiedAt: "2026-12-01T00:00:00.000Z", prunedAt: null }],
        runs: [{ kind: "ARCHIVE", category: "timeline", status: "INTERRUPTED", affected: 0, skipped: 0, detail: "2025-01", startedAt: "2026-12-01T00:00:00.000Z", finishedAt: null }],
        policies: state.policies, lastBackupAt: null,
      } }) },
      platformStorage: { useQuery: () => { state.platformQuery(); return { ...ready, data: {
        evaluatedAt: "2026-12-27T12:00:00.000Z", readOnly: true, databaseBytes: 734_003_200, volumeBytes: 1_048_576_000, alerts: [],
        organizations: [{ orgId: "o1", name: "Oficina Um", rows: 10, bytes: 1024, timeline: 5 }], tables: [{ key: "TimelineEvent", bytes: 524_288_000 }], backups: [],
      } }; } },
      retentionReport: { useQuery: () => ({ ...ready, data: {
        evaluatedAt: "2026-12-27T12:00:00.000Z", readOnly: true, status: "PROPOSTA", notice: "Somente leitura.", totals: { records: 1520, eligible: 12 },
        categories: [category, { ...category, key: "timeline-state", label: "Eventos que o sistema ainda consulta", total: 20, eligible: null, action: "MANTER" }],
        planWindows: [{ plan: "Free", days: 7, outside: 1400 }],
      } }) },
    },
  },
}));

import RetentionReportPage, { StorageCenter, formatBytes } from "./RetentionReportPage";

const html = (area?: "consumption" | "retention" | "history" | "platform") => renderToStaticMarkup(<StorageCenter initialArea={area} />);
const text = (area?: Parameters<typeof html>[0]) => html(area).replace(/<[^>]+>/g, "");
beforeEach(() => { Object.assign(state, { platform: false, storageError: false, policies: [] }); state.platformQuery.mockClear(); });

it("abre no consumo estimado, com alertas e a falta de cópia, sem inventar valor", () => {
  const page = renderToStaticMarkup(<RetentionReportPage />).replace(/<[^>]+>/g, "");
  expect(page).toContain("3,1 MB");
  expect(page).toContain("Sem estimativa");
  expect(page).toContain("Nenhuma cópia conferida registrada");
  expect(page).toContain("Sem registro");
  expect(page).not.toContain("Cobranças");
});

it("separa o que não vence por idade e apresenta a simulação por plano como hipótese", () => {
  const page = text("retention");
  expect(page).toContain("1.500 · 12 elegíveis");
  expect(page).toContain("20 · não vence por idade");
  expect(page).toContain("Free, 7 dias1.400");
  expect(page).toContain("nenhuma janela está em vigor");
  expect(page).toContain("Desligado");
});

it("não afirma que o descarte está desligado sem ler as políticas, e mostra o que está ligado", () => {
  state.storageError = true;
  expect(text("retention")).toContain("Não confirmado");
  Object.assign(state, { storageError: false, policies: [{ category: "outbox", days: 30, enabled: true }, { category: "sessions", days: 90, enabled: false }] });
  expect(text("retention")).toContain("Ligado em 1");
  expect(text("retention")).toContain("Fila de saída: 30 dias");
});

it("lista arquivos pelo mês certo e a manutenção interrompida", () => {
  expect(text("history")).toContain("janeiro de 2025");
  expect(text("history")).toContain("Interrompida");
});

it("só oferece e só consulta todas as empresas para a plataforma", () => {
  expect(text()).not.toContain("Todas as empresas");
  expect(text("platform")).not.toContain("Oficina Um");
  expect(state.platformQuery).not.toHaveBeenCalled();
  state.platform = true;
  expect(text()).toContain("Todas as empresas");
  expect(text("platform")).toContain("Oficina Um");
  expect(text("platform")).toContain("70% de 1.000 MB");
});

it("a única ação é atualizar: não há como apagar, arquivar ou ligar prazo", () => {
  state.platform = true;
  for (const area of ["consumption", "retention", "history", "platform"] as const) {
    const buttons = [...html(area).matchAll(/<button\b[^>]*>/g)].map(match => match[0]).filter(tag => !tag.includes('role="tab"'));
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain('aria-label="Atualizar"');
  }
});

it("formata tamanhos", () => {
  expect([0, 1023, 1536, 5 * 1024 ** 3].map(formatBytes)).toEqual(["0 B", "1.023 B", "1,5 KB", "5 GB"]);
});
