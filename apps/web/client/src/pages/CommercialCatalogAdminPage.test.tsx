import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/trpc", () => {
  const mutation = () => ({ isPending: false, mutateAsync: vi.fn() });
  return { trpc: { commercialCatalogAdmin: { publish: { useMutation: mutation }, retire: { useMutation: mutation } } } };
});

import {
  CatalogItemsTable,
  CatalogVersionsTable,
  DecisionPanel,
  PriceChangesTable,
  PublishingNotice,
} from "./CommercialCatalogAdminPage";
import {
  PUBLISHING_DISABLED_TEXT,
  catalogErrorKind,
  catalogHistoryItems,
  catalogOverviewStats,
  decisionAvailability,
  decisionConfirmation,
  decisionErrorText,
  defaultEffectiveFromInput,
  formatCents,
  localInputToIso,
  priceChangeView,
  validateDecisionForm,
  type CatalogVersionSummary,
} from "./CommercialCatalogAdmin.logic";

// MOD-07b: administração do catálogo comercial. Publicação desativada por padrão, decisões só
// com hash revisado, motivo e confirmação; a API decide o acesso.
const HASH = "c".repeat(64);
const version = (partial: Partial<CatalogVersionSummary> = {}): CatalogVersionSummary => ({
  version: "2027-01-01.modular-v3",
  status: "PROPOSAL",
  contentHash: HASH,
  effectiveFrom: null,
  effectiveUntil: null,
  publishedAt: null,
  retiredAt: null,
  notes: null,
  createdAt: "2026-12-08T12:00:00.000Z",
  integrity: { ok: true },
  ...partial,
});
const trpcError = (code: string, httpStatus: number, message = "x") => Object.assign(new Error(message), { name: "TRPCClientError", data: { code, httpStatus } });
const submitButton = (html: string) => html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? "";
const NOW = new Date("2026-12-08T15:00:00.000Z");

describe("regras de decisão", () => {
  it("publicação desativada bloqueia publicar e retirar, com o motivo", () => {
    for (const status of ["PROPOSAL", "PUBLISHED", "RETIRED", "DRAFT"] as const) {
      const result = decisionAvailability(version({ status }), false);
      expect(result.publish).toEqual({ allowed: false, reason: PUBLISHING_DISABLED_TEXT });
      expect(result.retire).toEqual({ allowed: false, reason: PUBLISHING_DISABLED_TEXT });
    }
  });

  it("liberada: só propostas íntegras são publicadas; proposta e publicada podem ser retiradas", () => {
    expect(decisionAvailability(version(), true)).toEqual({ publish: { allowed: true, reason: null }, retire: { allowed: true, reason: null } });
    expect(decisionAvailability(version({ integrity: { ok: false, error: "x" } }), true).publish.allowed).toBe(false);
    expect(decisionAvailability(version({ status: "PUBLISHED" }), true)).toMatchObject({ publish: { allowed: false }, retire: { allowed: true } });
    expect(decisionAvailability(version({ status: "RETIRED" }), true)).toMatchObject({ publish: { allowed: false }, retire: { allowed: false, reason: "Esta versão já foi retirada." } });
    expect(decisionAvailability(version({ status: "DRAFT" }), true).retire.allowed).toBe(false);
  });

  it("valida motivo (normalizado, 10–500) e vigência (não no passado) como a API", () => {
    const future = "2026-12-31T10:00";
    expect(validateDecisionForm({ kind: "publish", reason: "  curto    ", effectiveFrom: future }, NOW).errors.reason).toMatch(/10 caracteres/);
    expect(validateDecisionForm({ kind: "retire", reason: "x".repeat(501), effectiveFrom: "" }, NOW).errors.reason).toMatch(/500/);
    expect(validateDecisionForm({ kind: "publish", reason: "Motivo suficiente", effectiveFrom: "" }, NOW).errors.effectiveFrom).toBe("Informe o início da vigência.");
    expect(validateDecisionForm({ kind: "publish", reason: "Motivo suficiente", effectiveFrom: "2020-01-01T00:00" }, NOW).errors.effectiveFrom).toMatch(/passado/);
    const ok = validateDecisionForm({ kind: "publish", reason: "Motivo suficiente", effectiveFrom: future }, NOW);
    expect(ok.errors).toEqual({});
    expect(ok.effectiveFromIso).toBe(new Date(future).toISOString());
    expect(validateDecisionForm({ kind: "retire", reason: "Motivo suficiente", effectiveFrom: "lixo" }, NOW)).toEqual({ errors: {}, effectiveFromIso: null });
  });

  it("vigência padrão no futuro e conversão do campo local", () => {
    const value = defaultEffectiveFromInput(NOW);
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(new Date(localInputToIso(value)!).getTime()).toBeGreaterThan(NOW.getTime());
    expect(localInputToIso("31/12/2026")).toBeNull();
  });

  it("confirmação explica efeito e o que não muda", () => {
    const publish = decisionConfirmation("publish", "v3", "2026-12-31T13:00:00.000Z");
    expect(publish.title).toBe("Publicar a versão v3?");
    expect(publish.description).toMatch(/Stripe não são alterados/);
    expect(decisionConfirmation("retire", "v3", null).actionLabel).toBe("Retirar versão");
  });

  it("erros: 403 (inclui publicação desativada), 409 e 400 com mensagem da API", () => {
    expect(catalogErrorKind(trpcError("FORBIDDEN", 403))).toBe("forbidden");
    expect(catalogErrorKind(trpcError("CONFLICT", 409))).toBe("conflict");
    expect(catalogErrorKind(trpcError("BAD_REQUEST", 400))).toBe("invalid");
    expect(catalogErrorKind(trpcError("NOT_FOUND", 404))).toBe("not_found");
    expect(catalogErrorKind(trpcError("UNAUTHORIZED", 401))).toBe("unauthorized");
    expect(decisionErrorText(trpcError("FORBIDDEN", 403, "Publicação desativada neste ambiente.")).description).toBe("Publicação desativada neste ambiente.");
    expect(decisionErrorText(trpcError("CONFLICT", 409, "hash divergente"))).toEqual({ title: "A versão mudou", description: "hash divergente" });
  });
});

describe("preços", () => {
  it("formata em BRL e trata preço indefinido", () => {
    expect(formatCents(9900).replace(/\s/g, " ")).toBe("R$ 99,00");
    expect(formatCents(null)).toBe("Sem preço definido");
  });

  it("classifica aumento, redução, definição e remoção", () => {
    const item = { itemKind: "MODULE" as const, itemKey: "financeiro", name: "Financeiro" };
    expect(priceChangeView({ ...item, currentCents: 4900, proposedCents: 5900 })).toMatchObject({ direction: "increase", tone: "warning" });
    expect(priceChangeView({ ...item, currentCents: 5900, proposedCents: 4900 }).delta?.replace(/\s/g, " ")).toBe("−R$ 10,00");
    expect(priceChangeView({ ...item, currentCents: null, proposedCents: 4900 }).direction).toBe("defined");
    expect(priceChangeView({ ...item, currentCents: 4900, proposedCents: null }).direction).toBe("undefined");
  });

  it("resumo da visão geral", () => {
    expect(catalogOverviewStats([version(), version({ status: "PUBLISHED" }), version({ integrity: { ok: false, error: "x" } })])).toEqual({ total: 3, proposals: 2, published: 1, integrityFailures: 1 });
  });
});

describe("tela: acessibilidade e responsividade", () => {
  it("tabela de versões com legenda, cabeçalhos e região rolável nomeada (mobile)", () => {
    const html = renderToStaticMarkup(<CatalogVersionsTable versions={[version(), version({ version: "v2", status: "PUBLISHED", integrity: { ok: false, error: "x" } })]} selected="v2" onSelect={() => {}} />);
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Versões do catálogo"');
    expect(html).toContain("overflow-x-auto");
    expect(html).toContain("<caption");
    expect(html).toContain('scope="col"');
    expect(html).toContain('aria-label="Revisar a versão v2"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Integridade falhou");
  });

  it("comparação de preços acessível e estados sem dados", () => {
    const html = renderToStaticMarkup(<PriceChangesTable changes={[{ itemKind: "ADDON", itemKey: "creditos_ia", name: "Créditos de IA", currentCents: 1000, proposedCents: 1500 }]} comparedWith="v2" onHistory={() => {}} />);
    expect(html).toContain('aria-label="Comparação de preços"');
    expect(html).toContain('aria-label="Histórico de preço de Créditos de IA"');
    expect(html).toContain("Aumento");
    expect(renderToStaticMarkup(<PriceChangesTable changes={null} comparedWith="v2" onHistory={() => {}} />)).toContain("integridade desta versão falhou");
    expect(renderToStaticMarkup(<PriceChangesTable changes={[]} comparedWith="v2" onHistory={() => {}} />)).toContain("Nenhuma diferença");
  });

  it("aviso de publicação é uma nota acessível; desativada por padrão é somente leitura", () => {
    const html = renderToStaticMarkup(<PublishingNotice publishingEnabled={false} />);
    expect(html).toContain('role="note"');
    expect(html).toContain("Publicação desativada neste ambiente");
  });

  it("publicação desativada: formulário inteiro bloqueado, com o motivo visível", () => {
    const html = renderToStaticMarkup(<DecisionPanel version={version()} publishingEnabled={false} onDone={() => {}} />);
    expect(html.match(/type="radio"[^>]*disabled=""/g)).toHaveLength(2);
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
    expect(submitButton(html)).toContain('disabled=""');
    expect(html).toContain("COMMERCIAL_CATALOG_PUBLISHING_ENABLED");
  });

  it("publicação liberada: campos rotulados, hash revisado visível, botão largo no celular", () => {
    const html = renderToStaticMarkup(<DecisionPanel version={version()} publishingEnabled onDone={() => {}} />);
    expect(html).toMatch(/<label[^>]*for="[^"]+"[^>]*>Motivo \(auditado\)/);
    expect(html).toMatch(/<label[^>]*for="[^"]+"[^>]*>Início da vigência/);
    expect(html).toContain('type="datetime-local"');
    expect(html).toContain("<legend");
    expect(html).toContain(HASH);
    expect(html).toContain("w-full sm:w-auto");
    expect(submitButton(html)).not.toContain('disabled=""');
  });
});

describe("rota e superfície", () => {
  const app = readFileSync(resolve(__dirname, "../App.tsx"), "utf8");
  const page = readFileSync(resolve(__dirname, "CommercialCatalogAdminPage.tsx"), "utf8");

  it("rota /admin/commercial-catalog protegida com ADMIN (a API decide o acesso de plataforma)", () => {
    expect(app).toContain('<Route path="/admin/commercial-catalog" component={CommercialCatalogAdminRoute} />');
    expect(app).toMatch(/CommercialCatalogAdminRoute = lazyProtectedPage\(CommercialCatalogAdminPage, \{\s*requiredRoles: \["ADMIN"\],\s*\}\)/);
  });

  it("não fica no menu das organizações e usa só o BFF do catálogo (sem fetch direto nem Stripe)", () => {
    const layout = readFileSync(resolve(__dirname, "../components/MainLayout.tsx"), "utf8");
    expect(layout).not.toContain("/admin/commercial-catalog");
    expect(page).not.toMatch(/\bfetch\(|trpc\.billing|from ["'][^"']*stripe/i);
    expect(page).toContain("trpc.commercialCatalogAdmin.");
  });
});

describe("histórico por item, independente de mudança de preço (Codex P2, #1319)", () => {
  const definition = {
    core: { id: "core", name: "Nexo Core", priceCents: 9900 },
    modules: [
      { id: "financeiro", name: "Financeiro", priceCents: 4900, availability: "available" },
      { id: "gestao_fiscal", name: "Gestão fiscal", priceCents: null, availability: "external_provider" },
    ],
    addons: [{ id: "creditos_ia", name: "Créditos de IA", unit: "pacote", billing: "usage", priceCents: 1500, availability: "partial" }],
  };
  const revisions = [
    { itemKind: "PLAN" as const, itemKey: "PRO", amountCents: 19900 },
    { itemKind: "MODULE" as const, itemKey: "financeiro", amountCents: 4900 },
  ];

  it("lista planos, Core, todos os módulos e adicionais, mesmo sem nenhuma diferença de preço", () => {
    const items = catalogHistoryItems(definition, revisions);
    expect(items.map(i => `${i.itemKind}:${i.itemKey}`)).toEqual(["PLAN:PRO", "CORE:core", "MODULE:financeiro", "MODULE:gestao_fiscal", "ADDON:creditos_ia"]);
    expect(items.find(i => i.itemKey === "gestao_fiscal")).toMatchObject({ priceCents: null, detail: "depende de terceiro" });
    expect(items.find(i => i.itemKey === "creditos_ia")?.detail).toBe("por uso · pacote");
  });

  it("definição ilegível: só os planos gravados; sem itens, a tela explica", () => {
    expect(catalogHistoryItems(null, revisions).map(i => i.itemKind)).toEqual(["PLAN"]);
    expect(renderToStaticMarkup(<CatalogItemsTable items={[]} onHistory={() => {}} />)).toContain("não pôde ser lida");
  });

  it("versão vigente (comparação vazia): cada módulo e adicional tem botão de histórico acessível", () => {
    const html = renderToStaticMarkup(<CatalogItemsTable items={catalogHistoryItems(definition, revisions)} onHistory={() => {}} />);
    for (const name of ["Plano PRO", "Nexo Core", "Financeiro", "Gestão fiscal", "Créditos de IA"]) {
      expect(html).toContain(`aria-label="Histórico de preço de ${name}"`);
    }
    expect(html).toContain('aria-label="Itens e preços desta versão"');
    expect(html).toContain("<caption");
    expect(html).toContain("Sem preço definido");
  });

  it("a tela monta a lista de itens a partir da definição, não da comparação", () => {
    const page = readFileSync(resolve(__dirname, "CommercialCatalogAdminPage.tsx"), "utf8");
    expect(page).toContain("catalogHistoryItems(detail.definition, detail.priceRevisions)");
  });
});
