import { z } from "zod";

// ADR 0005 fase 2 — razão único de recebimentos (somente leitura no BFF; a API é a autoridade).
const cents = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const signed = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
const monthInput = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional();
export const ledgerMethod = z.enum(["CASH", "PIX", "CARD", "TRANSFER", "OTHER"]);
export const ledgerOrigin = z.enum(["CHARGES", "POS"]);

export const ledgerSummarySchema = z.object({
  scope: z.object({ month: z.string().nullable() }),
  kpiSource: z.enum(["LEGACY", "LEDGER"]),
  feesBasis: z.literal("SETTLEMENT_DATE_WITH_VOID_REVERSAL").optional(),
  rows: z.array(
    z.object({
      origin: ledgerOrigin,
      currency: z.string().length(3),
      grossSalesCents: signed,
      receivedCents: cents,
      refundedCents: signed,
      netReceiptsCents: signed,
      // §33: taxas do mês = liquidações do mês − anulações do mês (lançamento inverso); pode ser negativo.
      feesCents: signed,
      netAfterFeesCents: signed,
      settledNetCents: signed,
      settlementsCount: z.number().int().min(0),
      settlementFeesCents: cents.optional(),
      voidedFeesCents: cents.optional(),
      voidedSettlementsCount: z.number().int().min(0).optional(),
      pendingSettlementCents: cents,
      pendingSettlementCount: z.number().int().min(0),
    })
  ),
  definitions: z.record(z.string(), z.string()),
});
export type LedgerSummary = z.infer<typeof ledgerSummarySchema>;

const totalsPair = z.object({ receivedCents: signed, refundedCents: signed });
export const ledgerReconciliationSchema = z.object({
  status: z.enum(["MATCHED", "DIVERGED"]),
  scope: z.object({ month: z.string().nullable() }),
  generatedAt: z.string(),
  totals: z.object({
    CHARGES: z.object({ legacy: totalsPair, ledger: totalsPair, matches: z.boolean() }),
    POS: z.object({ legacy: totalsPair, ledger: totalsPair, matches: z.boolean() }),
  }),
  checks: z.array(z.object({ check: z.string(), count: z.number().int().min(0), sample: z.array(z.string()) })),
  byCurrency: z.array(z.object({ currency: z.string(), receivedCents: signed, refundedCents: signed })),
  byMethod: z
    .array(z.object({ origin: z.enum(["CHARGES", "POS"]), method: z.string(), legacy: totalsPair, ledger: totalsPair, matches: z.boolean() }))
    .default([]),
  byCurrencyCompare: z.array(z.object({ currency: z.string(), legacy: totalsPair, ledger: totalsPair, matches: z.boolean() })).default([]),
  policy: z.string(),
});
export type LedgerReconciliation = z.infer<typeof ledgerReconciliationSchema>;

export const ledgerKpiSourceSchema = z.object({
  kpiSource: z.enum(["LEGACY", "LEDGER"]),
  switchedAt: z.string().nullable(),
  switchedByUserId: z.string().nullable(),
  reconciliationSnapshot: z.unknown().nullable(),
});

const settlement = z.object({ id: z.string().uuid(), feeCents: cents, netCents: cents, settledAt: z.string(), reference: z.string().nullable() });
export const ledgerEntriesSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().uuid(),
      origin: ledgerOrigin,
      sourceType: z.enum(["CHARGE_PAYMENT", "CHARGE_REFUND", "CHARGE_REFUND_REVERSAL", "POS_PAYMENT", "POS_REFUND"]),
      sourceId: z.string(),
      kind: z.enum(["RECEIPT", "REFUND", "REFUND_REVERSAL"]),
      method: ledgerMethod,
      amountCents: cents,
      currency: z.string().length(3),
      occurredAt: z.string(),
      recordedVia: z.enum(["LIVE", "BACKFILL"]),
      chargeId: z.string().nullable(),
      salesOrderId: z.string().nullable(),
      settlement: settlement.nullable(),
      settleable: z.boolean(),
    })
  ),
  total: z.number().int().min(0),
  page: z.number().int().positive(),
  pages: z.number().int().positive(),
});
export type LedgerEntries = z.infer<typeof ledgerEntriesSchema>;
export const ledgerEntryViewSchema = z.object({
  id: z.string().uuid(),
  origin: ledgerOrigin,
  sourceType: z.string(),
  method: ledgerMethod,
  amountCents: cents,
  currency: z.string(),
  occurredAt: z.string(),
  settlements: z.array(settlement.extend({ status: z.enum(["ACTIVE", "VOIDED"]), grossCents: cents, voidedAt: z.string().nullable(), voidReason: z.string().nullable() })),
});

export const ledgerMonthInput = z.object({ month: monthInput });
export const ledgerEntriesInput = z.object({
  month: monthInput,
  origin: ledgerOrigin.optional(),
  settlement: z.enum(["PENDING", "SETTLED"]).optional(),
  page: z.number().int().positive().max(10_000).default(1),
});
export const settleReceiptInput = z.object({
  entryId: z.string().uuid(),
  entryKey: z.string().min(8).max(100),
  feeCents: cents.max(2_147_483_647),
  settledAt: z.string().datetime(),
  reference: z.string().trim().max(120).optional(),
});

// §30 — autoridade financeira dos KPIs (R5) e valores em outras moedas, nunca somados à moeda da empresa (R2).
export const otherCurrencyAmountSchema = z.object({
  currency: z.string().length(3),
  receivedCents: cents,
  refundedCents: signed,
  netCents: signed,
});
export const financialAuthorityInfoSchema = z.object({
  source: z.enum(["LEGACY", "LEDGER"]),
  currency: z.string().length(3),
  // null = leitura paralela não executada; false = documentos e razão divergem neste recorte.
  reconciled: z.boolean().nullable(),
  otherCurrencies: z.array(otherCurrencyAmountSchema),
});
export type FinancialAuthorityInfo = z.infer<typeof financialAuthorityInfoSchema>;

// §30 — monitoramento do razão (gravação, conciliação e falhas em tempo de execução).
export const ledgerMonitorSchema = z.object({
  state: z.enum(["OK", "DIVERGED", "RECORDING_DISABLED"]),
  checkedAt: z.string(),
  kpiSource: z.enum(["LEGACY", "LEDGER"]),
  recording: z.object({ active: z.boolean(), missing: z.array(z.string()), disabled: z.array(z.string()), checked: z.number().int().min(0) }),
  reconciliation: z.object({ status: z.enum(["MATCHED", "DIVERGED"]), issues: z.array(z.object({ check: z.string(), count: z.number().int().min(0) })) }),
  signals: z.object({
    total: z.number().int().min(0),
    byKind: z.object({ RECORDING_REJECTED: z.number().int().min(0), IMMUTABLE_VIOLATION: z.number().int().min(0), PARALLEL_DIVERGENCE: z.number().int().min(0) }),
    lastAt: z.string().nullable(),
    scope: z.string(),
  }),
  lastAlert: z.object({ action: z.enum(["LEDGER_MONITOR_ALERT", "LEDGER_MONITOR_RESOLVED"]), state: z.string().nullable(), at: z.string() }).nullable(),
  policy: z.string(),
  changed: z.boolean().optional(),
});
export type LedgerMonitor = z.infer<typeof ledgerMonitorSchema>;

// §31 — exportações para o contador (mês OU intervalo de datas locais; a API limita a 366 dias e 50.000 linhas).
const localDate = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
export const ledgerExportInput = z
  .object({ month: monthInput, from: localDate.optional(), to: localDate.optional(), origin: ledgerOrigin.optional() })
  .refine(v => Boolean(v.month) !== Boolean(v.from && v.to), "Informe um mês ou as duas datas.");
export const exportFileSchema = (prefix: "razao-recebimentos" | "liquidacoes" | "caixa") =>
  z.object({
    filename: z.string().regex(new RegExp(`^${prefix}-(\\d{4}-\\d{2}|\\d{4}-\\d{2}-\\d{2}_a_\\d{4}-\\d{2}-\\d{2})\\.csv$`)),
    rows: z.number().int().min(0),
    csv: z.string(),
  });
export type ExportFile = { filename: string; rows: number; csv: string };

// §31 — alertas configuráveis: recebimentos não liquidados há N dias e reembolsos do PDV pendentes há M dias.
const alertTotals = {
  count: z.number().int().min(0),
  byCurrency: z.array(z.object({ currency: z.string().length(3), count: z.number().int().min(0), amountCents: cents })),
  oldestAt: z.string().nullable(),
};
export const alertSettingsInput = z.object({
  settlementOverdueDays: z.number().int().min(1).max(365),
  pendingRefundDays: z.number().int().min(1).max(365),
});
export const ledgerAlertsSchema = z.object({
  generatedAt: z.string(),
  settings: alertSettingsInput.extend({ configured: z.boolean(), updatedAt: z.string().nullable() }),
  overdueSettlements: z.object({
    ...alertTotals,
    // §36 (G4): estorno integral identificado (informativo; o item continua no alerta — decisão do proprietário).
    fullyRefundedCount: z.number().int().min(0).optional(),
    items: z.array(z.object({ entryId: z.string(), origin: ledgerOrigin, method: ledgerMethod, amountCents: cents, currency: z.string().length(3), occurredAt: z.string(), ageDays: z.number().int().min(0),
      refundedCents: cents.nullable().optional(), fullyRefunded: z.boolean().optional() })),
  }),
  // §36 (G1): contestações (chargebacks) abertas no provedor — sem efeito contábil.
  openDisputes: z.object({
    count: z.number().int().min(0),
    byCurrency: z.array(z.object({ currency: z.string().length(3), count: z.number().int().min(0), amountCents: cents })),
    items: z.array(z.object({ id: z.string(), chargeId: z.string(), status: z.string(), statusLabel: z.string(), reason: z.string().nullable(), amountCents: cents, currency: z.string().length(3), openedAt: z.string() })),
    accountingEffect: z.literal(false),
  }).optional(),
  pendingRefunds: z.object({
    ...alertTotals,
    items: z.array(z.object({ refundId: z.string(), salesOrderId: z.string(), method: ledgerMethod, amountCents: cents, currency: z.string().length(3), createdAt: z.string(), ageDays: z.number().int().min(0) })),
  }),
});
export type LedgerAlerts = z.infer<typeof ledgerAlertsSchema>;

// §32 (AUD-24) — relatório financeiro periódico: frequência no fuso da empresa, conteúdo, destinatários e canais.
// E-mail externo fica desligado neste lote (`emailDelivery: "DISABLED"`): a preferência é guardada, nada é enviado.
const reportRecipient = z.object({
  userId: z.string().uuid(),
  inApp: z.boolean(),
  email: z.boolean(),
  immediateAlerts: z.boolean(),
});
export const reportScheduleInput = z
  .object({
    enabled: z.boolean(),
    frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
    hourLocal: z.number().int().min(0).max(23),
    weekday: z.number().int().min(0).max(6).optional(),
    monthDay: z.number().int().min(1).max(28).optional(),
    includeSummary: z.boolean(),
    includeAlerts: z.boolean(),
    includeDiagnostics: z.boolean(),
    skipWhenEmpty: z.boolean(),
    recipients: z.array(reportRecipient).max(20),
  })
  .refine(v => v.frequency !== "WEEKLY" || v.weekday !== undefined, "Informe o dia da semana.")
  .refine(v => v.frequency !== "MONTHLY" || v.monthDay !== undefined, "Informe o dia do mês (1 a 28).");
export type ReportScheduleInput = z.infer<typeof reportScheduleInput>;
export const reportScheduleSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY"]),
  hourLocal: z.number().int().min(0).max(23),
  weekday: z.number().int().min(0).max(6).nullable(),
  monthDay: z.number().int().min(1).max(28).nullable(),
  includeSummary: z.boolean(),
  includeAlerts: z.boolean(),
  includeDiagnostics: z.boolean(),
  skipWhenEmpty: z.boolean(),
  activeSince: z.string().nullable(),
  updatedAt: z.string().nullable(),
  timeZone: z.string(),
  nextDueAt: z.string().nullable(),
  recipients: z.array(reportRecipient.extend({ eligible: z.boolean() })),
  options: z.array(z.object({ userId: z.string(), role: z.enum(["ADMIN", "MANAGER"]), name: z.string().nullable() })),
  emailDelivery: z.enum(["ENABLED", "DISABLED"]),
});
export type ReportSchedule = z.infer<typeof reportScheduleSchema>;
export const reportPreviewSchema = z.object({
  content: z.object({ kind: z.string(), periodKey: z.string(), label: z.string(), attention: z.boolean(), empty: z.boolean() }).passthrough(),
  notification: z.object({ title: z.string(), message: z.string(), severity: z.enum(["INFO", "WARNING", "CRITICAL"]) }),
});
export const reportRunsSchema = z.object({
  runs: z.array(
    z.object({
      id: z.string(),
      periodKey: z.string(),
      kind: z.enum(["DAILY", "WEEKLY", "MONTHLY", "LEDGER_MONITOR"]),
      label: z.string(),
      createdAt: z.string(),
      attention: z.boolean(),
      title: z.string(),
      deliveries: z.record(z.string(), z.number().int().min(0)),
      outbox: z.object({ status: z.string(), attempts: z.number().int().min(0) }).nullable(),
    })
  ),
  pending: z.array(z.object({ eventType: z.string(), periodKey: z.string(), status: z.string(), attempts: z.number().int().min(0), createdAt: z.string() })),
});
export type ReportRuns = z.infer<typeof reportRunsSchema>;

// §34 — ADR 0006 opção B (aprovada pelo proprietário): resultado do mês depois de taxas como indicador principal,
// preservando o resultado antes de taxas. Taxas pela data da liquidação; anulação = lançamento inverso no mês da anulação.
const originFees = z.object({
  feesCents: signed,
  settlementFeesCents: cents,
  voidedFeesCents: cents,
  settlementsCount: z.number().int().min(0),
  voidedSettlementsCount: z.number().int().min(0),
});
export const monthlyResultInput = z.object({ month: monthInput }).optional();
export const monthlyResultSchema = z.object({
  month: z.string(),
  currency: z.string().length(3),
  kpiSource: z.enum(["LEGACY", "LEDGER"]),
  totalRevenueMonth: signed,
  refundedAmountMonth: signed,
  netRevenueMonth: signed,
  totalExpensesMonth: signed,
  netMonthlyResult: signed,
  feesMonth: signed,
  feesBreakdown: z.object({ settlementFeesCents: cents, voidedFeesCents: cents }),
  feesByOrigin: z.object({ charges: originFees, pos: originFees }),
  feesOtherCurrencies: z.array(z.object({ currency: z.string().length(3), feesCents: signed })),
  feesBasis: z.literal("SETTLEMENT_DATE_WITH_VOID_REVERSAL"),
  netMonthlyResultAfterFees: signed,
  otherCurrencies: z.array(z.object({ currency: z.string(), receivedCents: signed, refundedCents: signed, netCents: signed })).optional(),
  // §35 (R2): despesas classificadas em outra moeda, fora do resultado (sem conversão). Opcional para API anterior.
  expensesOtherCurrencies: z.array(z.object({ currency: z.string().length(3), totalExpenses: cents, count: z.number().int().min(0) })).optional(),
  // §36 (G5): recorrentes arquivadas antes da §35 (sem data de encerramento) — fora de todos os meses até decisão.
  legacyArchivedRecurring: z.object({ count: z.number().int().min(0), amountCents: cents, otherCurrenciesCount: z.number().int().min(0) }).optional(),
}).passthrough();
export type MonthlyResult = z.infer<typeof monthlyResultSchema>;

/** Sinal exibido das taxas (puro, testado): taxa positiva reduz o resultado; negativa (anulações) aumenta. */
export function feesDisplay(feesCents: number): { sign: "−" | "+" | ""; cents: number; tone: "reduces" | "increases" | "none" } {
  if (feesCents > 0) return { sign: "−", cents: feesCents, tone: "reduces" };
  if (feesCents < 0) return { sign: "+", cents: -feesCents, tone: "increases" };
  return { sign: "", cents: 0, tone: "none" };
}

/** §36 (G2) — alterações registradas no mês que mudam meses anteriores (somente leitura; nada é bloqueado). */
export const retroactiveChangesSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  timezone: z.string(),
  basis: z.string(),
  count: z.number().int().min(0),
  byAffectedMonth: z.array(z.object({ month: z.string(), count: z.number().int().min(0) })),
  truncated: z.boolean(),
  items: z.array(z.object({
    kind: z.enum(["RECEIPT_ENTRY", "SETTLEMENT", "EXPENSE_CREATED", "EXPENSE_UPDATED", "EXPENSE_ARCHIVED", "EXPENSE_DELETED", "TIMEZONE_CHANGED"]),
    id: z.string(), recordedAt: z.string(), affectedMonth: z.string(),
    amountCents: z.number().int().safe().nullable(), currency: z.string().length(3).nullable(), detail: z.string(),
  })),
});
export type RetroactiveChanges = z.infer<typeof retroactiveChangesSchema>;
