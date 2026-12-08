import type { AppStatusTone } from "@/components/app-system";
import { diagnosticErrorKind, type DiagnosticErrorKind } from "./IpDiagnostic.logic";

/**
 * MOD-07b: regras de exibição da administração do catálogo comercial (funções puras).
 *
 * A tela não decide acesso nem validade: a API (MOD-07a) exige operador da plataforma,
 * confere o hash revisado, o motivo, a vigência e a liberação de publicação. As regras
 * aqui só evitam enviar pedidos que a API recusaria e explicam o porquê.
 */

export type CatalogStatus = "DRAFT" | "PROPOSAL" | "PUBLISHED" | "RETIRED";

export type CatalogVersionSummary = {
  version: string;
  status: CatalogStatus;
  contentHash: string;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  publishedAt: string | null;
  retiredAt: string | null;
  notes: string | null;
  createdAt: string;
  integrity: { ok: true } | { ok: false; error: string };
};

export type CatalogPriceChange = {
  itemKind: "CORE" | "MODULE" | "ADDON";
  itemKey: string;
  name: string;
  currentCents: number | null;
  proposedCents: number | null;
};

/** Mesmos limites da API (`COMMERCIAL_DECISION_REASON_*`). */
export const DECISION_REASON_MIN = 10;
export const DECISION_REASON_MAX = 500;
/** A API aceita até 60 s de diferença de relógio; a tela exige o futuro. */
export const EFFECTIVE_FROM_TOLERANCE_MS = 60_000;

export const CATALOG_STATUS: Record<CatalogStatus, { label: string; tone: AppStatusTone }> = {
  DRAFT: { label: "Rascunho", tone: "neutral" },
  PROPOSAL: { label: "Proposta", tone: "info" },
  PUBLISHED: { label: "Publicada", tone: "success" },
  RETIRED: { label: "Retirada", tone: "neutral" },
};

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatCents(cents: number | null | undefined): string {
  return typeof cents === "number" ? BRL.format(cents / 100) : "Sem preço definido";
}

export function formatDateTime(value: string | null | undefined, timeZone = "America/Sao_Paulo"): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone }).format(date);
}

/** Hash curto para listas; o completo aparece no detalhe. */
export function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 12)}…` : hash;
}

export function integrityView(integrity: CatalogVersionSummary["integrity"]): { label: string; tone: AppStatusTone; detail: string | null } {
  return integrity.ok
    ? { label: "Íntegra", tone: "success", detail: null }
    : { label: "Integridade falhou", tone: "danger", detail: integrity.error };
}

export type PriceDirection = "increase" | "decrease" | "added" | "removed" | "defined" | "undefined";

export function priceChangeView(change: CatalogPriceChange): {
  direction: PriceDirection;
  label: string;
  tone: AppStatusTone;
  delta: string | null;
} {
  const { currentCents: before, proposedCents: after } = change;
  if (before === null && after === null) {
    // Entra ou sai sem preço: a API só lista itens que mudaram.
    return { direction: "added", label: "Item novo ou removido, sem preço", tone: "info", delta: null };
  }
  if (typeof before === "number" && typeof after === "number") {
    const diff = after - before;
    const sign = diff > 0 ? "+" : "−";
    return diff > 0
      ? { direction: "increase", label: "Aumento", tone: "warning", delta: `${sign}${formatCents(Math.abs(diff))}` }
      : { direction: "decrease", label: "Redução", tone: "info", delta: `${sign}${formatCents(Math.abs(diff))}` };
  }
  return before === null
    ? { direction: "defined", label: "Preço definido", tone: "warning", delta: null }
    : { direction: "undefined", label: "Preço removido", tone: "danger", delta: null };
}

export const ITEM_KIND_LABEL: Record<CatalogPriceChange["itemKind"] | "PLAN", string> = {
  PLAN: "Plano",
  CORE: "Core",
  MODULE: "Módulo",
  ADDON: "Adicional",
};

export type CatalogDecisionKind = "publish" | "retire";

export type DecisionAvailability = { allowed: boolean; reason: string | null };

export const PUBLISHING_DISABLED_TEXT =
  "Publicação e retirada estão desativadas neste ambiente. A liberação depende de aprovação do proprietário (COMMERCIAL_CATALOG_PUBLISHING_ENABLED).";

/** O que a API aceitaria para esta versão. A API confere de novo (hash, estado e vigência). */
export function decisionAvailability(
  version: Pick<CatalogVersionSummary, "status" | "integrity">,
  publishingEnabled: boolean,
): Record<CatalogDecisionKind, DecisionAvailability> {
  const disabled = { allowed: false, reason: PUBLISHING_DISABLED_TEXT };
  if (!publishingEnabled) return { publish: disabled, retire: disabled };
  const publish: DecisionAvailability =
    version.status !== "PROPOSAL"
      ? { allowed: false, reason: "Somente propostas podem ser publicadas." }
      : !version.integrity.ok
        ? { allowed: false, reason: "A integridade desta versão falhou; ela não pode ser publicada." }
        : { allowed: true, reason: null };
  const retire: DecisionAvailability =
    version.status === "PROPOSAL" || version.status === "PUBLISHED"
      ? { allowed: true, reason: null }
      : { allowed: false, reason: version.status === "RETIRED" ? "Esta versão já foi retirada." : "Rascunhos não são retirados por aqui." };
  return { publish, retire };
}

export function normalizeReason(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** `datetime-local` (horário do navegador) → ISO com fuso; `null` se inválido. */
export function localInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Valor inicial do campo de vigência: o próximo minuto cheio daqui a uma hora, no horário local. */
export function defaultEffectiveFromInput(now: Date): string {
  const date = new Date(now.getTime() + 60 * 60_000);
  date.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export type DecisionFormInput = { kind: CatalogDecisionKind; reason: string; effectiveFrom: string };
export type DecisionFormErrors = Partial<Record<"reason" | "effectiveFrom", string>>;

export function validateDecisionForm(input: DecisionFormInput, now: Date): { errors: DecisionFormErrors; effectiveFromIso: string | null } {
  const errors: DecisionFormErrors = {};
  const reason = normalizeReason(input.reason);
  if (reason.length < DECISION_REASON_MIN) errors.reason = `Explique o motivo em pelo menos ${DECISION_REASON_MIN} caracteres.`;
  else if (reason.length > DECISION_REASON_MAX) errors.reason = `Use no máximo ${DECISION_REASON_MAX} caracteres.`;
  let effectiveFromIso: string | null = null;
  if (input.kind === "publish") {
    effectiveFromIso = localInputToIso(input.effectiveFrom);
    if (!effectiveFromIso) errors.effectiveFrom = "Informe o início da vigência.";
    else if (new Date(effectiveFromIso).getTime() < now.getTime() - EFFECTIVE_FROM_TOLERANCE_MS) {
      errors.effectiveFrom = "A vigência não pode começar no passado.";
    }
  }
  return { errors, effectiveFromIso };
}

export function decisionConfirmation(kind: CatalogDecisionKind, version: string, effectiveFromIso: string | null) {
  return kind === "publish"
    ? {
        title: `Publicar a versão ${version}?`,
        description: `A versão passa a valer em ${formatDateTime(effectiveFromIso)} e encerra a vigência da publicação atual. Assinaturas, preços dos planos e a Stripe não são alterados. A decisão e o motivo ficam na auditoria.`,
        actionLabel: "Publicar versão",
      }
    : {
        title: `Retirar a versão ${version}?`,
        description: "A versão deixa de poder ser publicada; se estiver em vigor, a vigência termina agora. Assinaturas, preços dos planos e a Stripe não são alterados. A decisão e o motivo ficam na auditoria.",
        actionLabel: "Retirar versão",
      };
}

export type CatalogErrorKind = DiagnosticErrorKind | "conflict" | "invalid" | "not_found";

/** Reaproveita a classificação do diagnóstico e acrescenta os retornos das decisões. */
export function catalogErrorKind(error: unknown): CatalogErrorKind {
  const data = (error as { data?: { code?: string; httpStatus?: number } | null } | null)?.data;
  if (data?.code === "CONFLICT" || data?.httpStatus === 409) return "conflict";
  if (data?.code === "BAD_REQUEST" || data?.httpStatus === 400) return "invalid";
  if (data?.code === "NOT_FOUND" || data?.httpStatus === 404) return "not_found";
  return diagnosticErrorKind(error);
}

export const CATALOG_ERROR_TEXT: Record<CatalogErrorKind, { title: string; description: string }> = {
  forbidden: { title: "Acesso negado", description: "A administração do catálogo comercial é restrita aos administradores da plataforma. A autorização é decidida pela API, não por esta tela." },
  unauthorized: { title: "Sessão expirada", description: "Entre novamente para continuar." },
  rate_limited: { title: "Muitas consultas seguidas", description: "Aguarde alguns instantes e tente novamente." },
  unavailable: { title: "Serviço temporariamente indisponível", description: "Tente novamente em alguns instantes." },
  no_response: { title: "Sem resposta do servidor", description: "A consulta não recebeu uma resposta válida. Tente novamente." },
  error: { title: "Não foi possível carregar", description: "Ocorreu um erro inesperado. Tente novamente." },
  conflict: { title: "A versão mudou", description: "O conteúdo ou o estado não é mais o revisado (hash divergente ou vigência em conflito). Recarregue e revise antes de decidir." },
  invalid: { title: "Pedido recusado", description: "Confira o motivo e a vigência informados." },
  not_found: { title: "Versão não encontrada", description: "A versão pode ter sido removida. Recarregue a lista." },
};

/** Mensagem de uma decisão recusada. A recusa por liberação desligada (403) tem texto próprio. */
export function decisionErrorText(error: unknown): { title: string; description: string } {
  const kind = catalogErrorKind(error);
  const apiMessage = (error as { message?: unknown } | null)?.message;
  if (kind === "forbidden") {
    return { title: "Decisão recusada pela API", description: typeof apiMessage === "string" && apiMessage.trim() ? apiMessage : CATALOG_ERROR_TEXT.forbidden.description };
  }
  if ((kind === "conflict" || kind === "invalid") && typeof apiMessage === "string" && apiMessage.trim()) {
    return { title: CATALOG_ERROR_TEXT[kind].title, description: apiMessage };
  }
  return CATALOG_ERROR_TEXT[kind];
}

export function catalogOverviewStats(versions: readonly CatalogVersionSummary[]) {
  return {
    total: versions.length,
    proposals: versions.filter(v => v.status === "PROPOSAL").length,
    published: versions.filter(v => v.status === "PUBLISHED").length,
    integrityFailures: versions.filter(v => !v.integrity.ok).length,
  };
}

export type CatalogItemKind = "PLAN" | "CORE" | "MODULE" | "ADDON";

export type CatalogHistoryItem = {
  itemKind: CatalogItemKind;
  itemKey: string;
  name: string;
  priceCents: number | null;
  detail: string | null;
};

type DefinitionForItems = {
  core: { id: string; name: string; priceCents: number | null };
  modules: ReadonlyArray<{ id: string; name: string; priceCents: number | null; availability: string }>;
  addons: ReadonlyArray<{ id: string; name: string; unit: string; billing: string; priceCents: number | null; availability: string }>;
} | null;

const AVAILABILITY_LABEL: Record<string, string> = {
  available: "disponível",
  partial: "parcial",
  unavailable: "indisponível",
  external_provider: "depende de terceiro",
};

/**
 * Todos os itens com preço da versão, para abrir o histórico de qualquer um, mudando ou não de preço
 * (apontamento do Codex na #1319). Planos tradicionais vêm das revisões gravadas com a versão.
 */
export function catalogHistoryItems(
  definition: DefinitionForItems,
  priceRevisions: ReadonlyArray<{ itemKind: CatalogItemKind; itemKey: string; amountCents: number | null }>,
): CatalogHistoryItem[] {
  const items: CatalogHistoryItem[] = [];
  for (const revision of priceRevisions) {
    if (revision.itemKind !== "PLAN") continue;
    items.push({ itemKind: "PLAN", itemKey: revision.itemKey, name: `Plano ${revision.itemKey}`, priceCents: revision.amountCents, detail: "plano tradicional" });
  }
  if (definition) {
    items.push({ itemKind: "CORE", itemKey: definition.core.id, name: definition.core.name, priceCents: definition.core.priceCents, detail: null });
    for (const module of definition.modules) {
      items.push({ itemKind: "MODULE", itemKey: module.id, name: module.name, priceCents: module.priceCents, detail: AVAILABILITY_LABEL[module.availability] ?? module.availability });
    }
    for (const addon of definition.addons) {
      items.push({ itemKind: "ADDON", itemKey: addon.id, name: addon.name, priceCents: addon.priceCents, detail: `${addon.billing === "usage" ? "por uso" : "mensal"} · ${addon.unit}` });
    }
  }
  return items;
}
