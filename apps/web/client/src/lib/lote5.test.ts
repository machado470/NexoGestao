import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { centsToMoneyInput } from "@/components/ChargeSettlementDialogs";
import { parseMoneyInputToCents } from "./money-input";
import { isOperationalSeverity, statusBadgeText } from "./operational-semantics";
import { shouldReloadStaleBuild } from "./stale-build";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("selo de situação", () => {
  it("mostra o texto informado e nunca o troca por outra situação", () => {
    for (const label of ["Agendado", "Sem avaliação", "3 agendamentos nesta visão", "Cancelada", "Confirmado"]) expect(statusBadgeText(label)).toBe(label);
    expect(isOperationalSeverity("Sem avaliação")).toBe(false);
  });
  it("traduz só os códigos conhecidos", () => {
    expect(statusBadgeText("WARNING")).toBe("Atenção necessária");
    expect(statusBadgeText("failed")).toBe("Condição crítica");
    expect(statusBadgeText("QUALQUER_COISA")).toBe("QUALQUER_COISA");
    expect(statusBadgeText("")).toBe("Não informado");
    expect(isOperationalSeverity("constructor")).toBe(false);
  });
});

describe("aba aberta durante uma publicação", () => {
  it("recarrega uma vez e não entra em laço", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
    expect(shouldReloadStaleBuild(storage, 1_000_000)).toBe(true);
    expect(shouldReloadStaleBuild(storage, 1_030_000)).toBe(false);
    expect(shouldReloadStaleBuild(storage, 1_070_000)).toBe(true);
  });
  it("sem armazenamento, não recarrega", () => {
    const blocked = { getItem: () => { throw new Error("bloqueado"); }, setItem: () => undefined };
    expect(shouldReloadStaleBuild(blocked, 1)).toBe(false);
  });
});

describe("rotas e telas de erro", () => {
  it("nenhuma rota cria componente durante o render, o que apagaria o que a pessoa digitou", () => {
    const app = read("../App.tsx");
    // Os endereços antigos só redirecionam e não guardam nada digitado.
    expect(app.match(/component=\{(?:publicPage|onboardingPage|authPage|directAuthPage|protectedPage|lazyProtectedPage)\(/g)).toBeNull();
    expect(app).not.toMatch(/Page\(\w+\)\(\)\}/);
  });
  it("detalhe técnico do erro só aparece em desenvolvimento", () => {
    const source = read("../components/ErrorBoundary.tsx");
    expect(source.indexOf("import.meta.env.DEV ?")).toBeGreaterThan(0);
    expect(source.indexOf("import.meta.env.DEV ?")).toBeLessThan(source.indexOf("{stack}</pre>"));
    expect(read("../main.tsx")).not.toContain("${error.stack ?? error.message}</pre>");
  });
});

describe("pagamento manual", () => {
  it("o saldo aparece em reais e volta aos mesmos centavos", () => {
    for (const cents of [1, 99, 12_345, 1_000_000]) expect(parseMoneyInputToCents(centsToMoneyInput(cents))).toBe(cents);
    expect(centsToMoneyInput(12_345)).toBe("123,45");
    expect(parseMoneyInputToCents("0,00")).toBeNull();
  });
});

describe("janelas", () => {
  it("o botão Fechar fica acima do cabeçalho fixo, com alvo de 44 px", () => {
    const dialog = read("../components/ui/dialog.tsx");
    expect(dialog).toContain("z-10 grid size-11");
    expect(dialog).toContain('<span className="sr-only">Fechar</span>');
  });
});

describe("telas de entrada", () => {
  it("o formulário não é remontado quando a verificação da sessão termina", () => {
    const app = read("../App.tsx");
    expect(app).not.toContain('if (authState === "validating") return <Component />;');
  });
});
