import { z } from "zod";
import { financeReaderProcedure, rolesProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import {
  reportPreviewSchema,
  reportRunsSchema,
  reportScheduleInput,
  reportScheduleSchema,
  alertSettingsInput,
  exportFileSchema,
  ledgerAlertsSchema,
  retroactiveChangesSchema,
  ledgerExportInput,
  ledgerEntriesInput,
  ledgerEntriesSchema,
  ledgerEntryViewSchema,
  ledgerKpiSourceSchema,
  ledgerMonitorSchema,
  ledgerMonthInput,
  ledgerReconciliationSchema,
  ledgerSummarySchema,
  settleReceiptInput,
} from "../../shared/ledger";

/** ADR 0005 fase 2 — razão de recebimentos. Leitura e liquidação: ADMIN/MANAGER; troca da fonte dos KPIs: ADMIN. */
const financeProcedure = financeReaderProcedure;
const adminOnly = rolesProcedure([]);
const read = async (ctx: any, path: string) => unwrapNexoApiResponse(await nexoFetch(ctx, `/finance/ledger/${path}`, { method: "GET" }));
const write = async (ctx: any, path: string, input: unknown) =>
  unwrapNexoApiResponse(await nexoFetch(ctx, `/finance/ledger/${path}`, { method: "POST", body: JSON.stringify(input) }));
const put = async (ctx: any, path: string, input: unknown) =>
  unwrapNexoApiResponse(await nexoFetch(ctx, `/finance/ledger/${path}`, { method: "PUT", body: JSON.stringify(input) }));
const qs = (input: Record<string, string | number | undefined>) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(input)) if (v !== undefined && v !== "") params.set(k, String(v));
  const text = params.toString();
  return text ? `?${text}` : "";
};

export const ledgerRouter = router({
  summary: financeProcedure.input(ledgerMonthInput).query(async ({ ctx, input }) => ledgerSummarySchema.parse(await read(ctx, `summary${qs({ month: input.month })}`))),
  reconciliation: financeProcedure
    .input(ledgerMonthInput)
    .query(async ({ ctx, input }) => ledgerReconciliationSchema.parse(await read(ctx, `reconciliation${qs({ month: input.month })}`))),
  entries: financeProcedure.input(ledgerEntriesInput).query(async ({ ctx, input }) => ledgerEntriesSchema.parse(await read(ctx, `entries${qs(input)}`))),
  settle: financeProcedure
    .input(settleReceiptInput)
    .mutation(async ({ ctx, input: { entryId, ...input } }) => ledgerEntryViewSchema.parse(await write(ctx, `entries/${encodeURIComponent(entryId)}/settlements`, input))),
  voidSettlement: financeProcedure
    .input(z.object({ settlementId: z.string().uuid(), reason: z.string().trim().min(3).max(200) }))
    .mutation(async ({ ctx, input: { settlementId, ...input } }) => ledgerEntryViewSchema.parse(await write(ctx, `settlements/${encodeURIComponent(settlementId)}/void`, input))),
  kpiSource: financeProcedure.query(async ({ ctx }) => ledgerKpiSourceSchema.parse(await read(ctx, "kpi-source"))),
  switchKpiSource: adminOnly
    .input(z.object({ target: z.enum(["LEDGER", "LEGACY"]) }))
    .mutation(async ({ ctx, input }) => ledgerKpiSourceSchema.parse(await write(ctx, "kpi-source", input))),
  // §30: monitoramento (gravação ativa, conciliação, falhas registradas); a verificação manual audita só mudança de estado.
  monitor: financeProcedure.query(async ({ ctx }) => ledgerMonitorSchema.parse(await read(ctx, "monitor"))),
  runMonitor: adminOnly.mutation(async ({ ctx }) => ledgerMonitorSchema.parse(await write(ctx, "monitor/check", {}))),
  // §31: arquivos para o contador (a API audita cada exportação) e alertas com limites configuráveis (ADMIN).
  exportEntries: financeProcedure
    .input(ledgerExportInput)
    .query(async ({ ctx, input }) => exportFileSchema("razao-recebimentos").parse(await read(ctx, `exports/entries${qs(input)}`))),
  exportSettlements: financeProcedure
    .input(ledgerExportInput)
    .query(async ({ ctx, input: { origin: _origin, ...input } }) => exportFileSchema("liquidacoes").parse(await read(ctx, `exports/settlements${qs(input)}`))),
  alerts: financeProcedure.query(async ({ ctx }) => ledgerAlertsSchema.parse(await read(ctx, "alerts"))),
  // §36 (G2): o que foi registrado no mês e muda meses anteriores (somente leitura).
  retroactiveChanges: financeProcedure
    .input(ledgerMonthInput)
    .query(async ({ ctx, input }) => retroactiveChangesSchema.parse(await read(ctx, `retroactive-changes${qs({ month: input.month })}`))),
  updateAlertSettings: adminOnly
    .input(alertSettingsInput)
    .mutation(async ({ ctx, input }) => ledgerAlertsSchema.parse(await write(ctx, "alerts/settings", input))),
  // §32 (AUD-24): relatório periódico pela Outbox e notificações internas; só ADMIN altera a agenda e os destinatários.
  reportSchedule: financeProcedure.query(async ({ ctx }) => reportScheduleSchema.parse(await read(ctx, "report-schedule"))),
  updateReportSchedule: adminOnly
    .input(reportScheduleInput)
    .mutation(async ({ ctx, input }) => reportScheduleSchema.parse(await put(ctx, "report-schedule", input))),
  previewReport: financeProcedure.mutation(async ({ ctx }) => reportPreviewSchema.parse(await write(ctx, "report-schedule/preview", {}))),
  reportRuns: financeProcedure.query(async ({ ctx }) => reportRunsSchema.parse(await read(ctx, "report-schedule/runs"))),
});
