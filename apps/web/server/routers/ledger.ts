import { z } from "zod";
import { rolesProcedure, router } from "../_core/trpc";
import { nexoFetch } from "../_core/nexoClient";
import { unwrapNexoApiResponse } from "../_core/nexoEnvelope";
import {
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
const financeProcedure = rolesProcedure(["MANAGER"]);
const adminOnly = rolesProcedure([]);
const read = async (ctx: any, path: string) => unwrapNexoApiResponse(await nexoFetch(ctx, `/finance/ledger/${path}`, { method: "GET" }));
const write = async (ctx: any, path: string, input: unknown) =>
  unwrapNexoApiResponse(await nexoFetch(ctx, `/finance/ledger/${path}`, { method: "POST", body: JSON.stringify(input) }));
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
});
