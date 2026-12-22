import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { LumaLogo } from "./LumaLogo";
import { LumaWorkspace } from "./LumaWorkspace";
import { readFileSync } from "node:fs";
import { AssistantEntryPanel } from "../AssistantEntryPanel";
import { LumaChatView, type LumaChatViewProps } from "./LumaChatView";
import {
  LUMA_ERROR_TEXT,
  LUMA_MAX_MESSAGES,
  initialLumaChatState,
  lumaChatReducer,
  lumaSuggestions,
  normalizeQuestion,
  type LumaChatMessage,
} from "./luma-chat-state";

/** wouter precisa de `ssrPath` para renderizar links fora do navegador. */
const ssr = (node: ReactNode) => renderToStaticMarkup(<Router ssrPath="/dashboard">{node}</Router>);

const view = (props: Partial<LumaChatViewProps> = {}) =>
  ssr(
    <LumaChatView
      messages={[]}
      pending={false}
      draft=""
      suggestions={lumaSuggestions("ADMIN")}
      onDraftChange={vi.fn()}
      onAsk={vi.fn()}
      onRetry={vi.fn()}
      onClear={vi.fn()}
      canOpenRoute={() => true}
      {...props}
    />,
  );

const answer: LumaChatMessage = {
  id: "l2",
  from: "luma",
  status: "answered",
  text: "Você recebeu R$ 1.234,56 nesta semana [f1].",
  sources: [{ tool: "recebimentos", route: "/finances", period: "semana atual", facts: [{ id: "f1", label: "Recebido na semana", value: "R$ 1.234,56" }] }],
};

describe("Luma L1-B — estado da conversa", () => {
  it("normaliza a pergunta: sem vazio e no máximo 500 caracteres", () => {
    expect(normalizeQuestion("  Oi  ")).toBe("Oi");
    expect(normalizeQuestion("   ")).toBeNull();
    expect(normalizeQuestion("x".repeat(501))).toBeNull();
  });

  it("pergunta → pendente → resposta; não aceita nova pergunta enquanto pendente", () => {
    let state = lumaChatReducer(initialLumaChatState, { type: "ask", question: "Quanto recebi?" });
    expect(state.pending).toBe(true);
    expect(lumaChatReducer(state, { type: "ask", question: "Outra" })).toBe(state);
    expect(lumaChatReducer(state, { type: "clear" })).toBe(state);
    state = lumaChatReducer(state, { type: "answer", answer: { status: "answered", text: "R$ 1,00 [f1]", sources: [] } });
    expect(state.pending).toBe(false);
    expect(state.messages.map((m) => m.from)).toEqual(["user", "luma"]);
    expect(lumaChatReducer(state, { type: "clear" })).toEqual(initialLumaChatState);
  });

  it("falha de rede vira mensagem com nova tentativa da mesma pergunta", () => {
    const state = lumaChatReducer(lumaChatReducer(initialLumaChatState, { type: "ask", question: "Agenda?" }), { type: "fail", question: "Agenda?" });
    expect(state.messages[state.messages.length - 1]).toMatchObject({ from: "luma", status: "error", text: LUMA_ERROR_TEXT, question: "Agenda?" });
  });

  it("guarda no máximo 20 mensagens", () => {
    let state = initialLumaChatState;
    for (let i = 0; i < 15; i += 1) {
      state = lumaChatReducer(state, { type: "ask", question: `p${i}` });
      state = lumaChatReducer(state, { type: "answer", answer: { status: "no_data", text: "Sem dados.", sources: [] } });
    }
    expect(state.messages).toHaveLength(LUMA_MAX_MESSAGES);
  });

  it("sugestões seguem as ferramentas do papel (financeiro só ADMIN/MANAGER; estoque só ADMIN)", () => {
    expect(lumaSuggestions("ADMIN")).toContain("Quanto recebi esta semana?");
    expect(lumaSuggestions("ADMIN")).toContain("Preciso repor o estoque?");
    expect(lumaSuggestions("MANAGER")).toContain("Quanto recebi esta semana?");
    expect(lumaSuggestions("MANAGER")).not.toContain("Preciso repor o estoque?");
    for (const role of ["STAFF", "VIEWER"] as const) {
      expect(lumaSuggestions(role).join(" ")).not.toMatch(/recebi|estoque/);
    }
    expect(lumaSuggestions("CONTRACTOR")).toEqual([]);
    expect(lumaSuggestions(null)).toEqual([]);
  });
});

describe("Luma L1-B — tela da conversa", () => {
  it("vazia: sugestões, campo com rótulo e envio desabilitado sem texto", () => {
    const html = view();
    expect(html).toContain('aria-label="Sugestões de perguntas"');
    expect(html).toContain("Quanto recebi esta semana?");
    expect(html).toContain('<label for="luma-question" class="sr-only">Pergunte à Luma</label>');
    expect(html).toMatch(/maxlength="500"/i);
    expect(html).toMatch(/<button type="submit" disabled=""[^>]*aria-label="Enviar pergunta"/);
    expect(html).toContain("A conversa não fica salva.");
    expect(html).not.toContain("Limpar conversa");
  });

  it("STAFF não vê sugestão financeira nem de estoque (verificado só na lista de sugestões)", () => {
    const html = view({ suggestions: lumaSuggestions("STAFF") });
    const list = html.match(/<ul aria-label="Sugestões de perguntas"[\s\S]*?<\/ul>/)?.[0] ?? "";
    expect(list).toContain("Como está minha agenda hoje?");
    expect(list).not.toContain("Quanto recebi esta semana?");
    expect(list).not.toContain("Preciso repor o estoque?");
    const admin = view({ suggestions: lumaSuggestions("ADMIN") }).match(/<ul aria-label="Sugestões de perguntas"[\s\S]*?<\/ul>/)?.[0] ?? "";
    expect(admin).toContain("Quanto recebi esta semana?");
  });

  it("resposta com fonte: rótulo, período, fatos e link só quando a rota é permitida", () => {
    const messages: LumaChatMessage[] = [{ id: "u1", from: "user", text: "Quanto recebi?" }, answer];
    const html = view({ messages });
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Fontes");
    expect(html).toContain('href="/finances"');
    expect(html).toContain("semana atual");
    expect(html).toContain("Recebido na semana");
    expect(html).toContain("Limpar conversa");
    expect(view({ messages, canOpenRoute: () => false })).not.toContain('href="/finances"');
  });

  it("pendente: indicador de consulta e envio bloqueado", () => {
    const html = view({ messages: [{ id: "u1", from: "user", text: "Agenda?" }], pending: true, draft: "Outra" });
    expect(html).toContain('role="status"');
    expect(html).toContain("Luma está consultando os dados");
    expect(html).toMatch(/<button type="submit" disabled=""/);
  });

  it("estados sem resposta do modelo têm selo próprio", () => {
    const cases = [
      ["facts_only", "Números da fonte"],
      ["no_data", "Sem dados"],
      ["limit", "Limite de uso"],
      ["unavailable", "Indisponível"],
    ] as const;
    for (const [status, label] of cases) {
      expect(view({ messages: [{ id: "l1", from: "luma", status, text: "…", sources: [] }] })).toContain(label);
    }
    expect(view({ messages: [answer] })).not.toMatch(/Números da fonte|Indisponível|Limite de uso/);
  });

  it("falha de conexão oferece nova tentativa", () => {
    const html = view({ messages: [{ id: "l1", from: "luma", status: "error", text: LUMA_ERROR_TEXT, sources: [], question: "Agenda?" }] });
    expect(html).toContain("Falha de conexão");
    expect(html).toContain("Tentar novamente");
  });

  it("contador aparece perto do limite de 500 caracteres", () => {
    expect(view({ draft: "x".repeat(450) })).toContain("50 caracteres restantes");
    expect(view({ draft: "x".repeat(10) })).not.toContain("caracteres restantes");
  });
});

describe("Luma L1-B — card do Dashboard V5", () => {
  it("sem chat (interruptor desligado): igual ao aprovado, sem campo de pergunta", () => {
    const html = ssr(<AssistantEntryPanel role="ADMIN" />);
    expect(html).toContain("Chat em preparação");
    expect(html).not.toContain("<input");
  });

  it("com chat: a conversa substitui o aviso de preparação", () => {
    const html = ssr(<AssistantEntryPanel role="ADMIN" chat={<div data-testid="chat">conversa</div>} />);
    expect(html).toContain("conversa");
    expect(html).not.toContain("Chat em preparação");
    expect(html).toContain("A Luma só consulta dados da sua empresa");
  });
});

describe("Luma — experiência dedicada Premium", () => {
  it("usa a marca aprovada, o nome do usuário e o compositor com seletor", () => {
    const html = view({ workspace: { name: "William Machado" } });
    expect(html).toContain("data-luma-workspace");
    expect(html).toContain("Luma<span");
    expect(html).toContain("Olá, William.");
    expect(html).toContain("luma-logo-animated");
    expect(html).toContain('aria-label="Modo da Luma: Consultora"');
    expect(html).toContain("<textarea");
    expect(html).toMatch(/maxlength="500"/i);
    expect(html).toContain("A conversa não fica salva.");
    expect(html).not.toContain("max-h-80");
  });

  it("mantém as fontes oficiais, estado de consulta e nova conversa na tela inteira", () => {
    const messages: LumaChatMessage[] = [{ id: "u1", from: "user", text: "Quanto recebi?" }, answer];
    const html = view({ workspace: {}, messages });
    expect(html).toContain("luma-thread");
    expect(html).toContain("Fontes");
    expect(html).toContain('aria-label="Nova conversa"');
    expect(html).toContain('href="/finances"');
    expect(view({ workspace: {}, messages, canOpenRoute: () => false })).not.toContain('href="/finances"');
    expect(view({ workspace: {}, messages, pending: true })).toContain("Luma está consultando os dados");
  });

  it("mostra contexto apenas na página dedicada e apenas com fontes da resposta mais recente", () => {
    const messages: LumaChatMessage[] = [{ id: "u1", from: "user", text: "Quanto recebi?" }, answer];
    const desktop = view({ workspace: {}, messages });
    expect(desktop).toContain('aria-label="Contexto da conversa"');
    expect(desktop).toContain("Dados citados na resposta mais recente.");
    expect(desktop).toContain('aria-label="Abrir contexto da conversa"');
    expect(view({ messages })).not.toContain('aria-label="Contexto da conversa"');
    const noSources: LumaChatMessage = { id: "l3", from: "luma", status: "no_data", text: "Sem dados.", sources: [] };
    expect(view({ workspace: {}, messages: [...messages, noSources] })).not.toContain('aria-label="Contexto da conversa"');
    expect(view({ workspace: {}, messages, canOpenRoute: () => false })).not.toContain('href="/finances"');
  });

  it("F2: contexto é coluna irmã da conversa, recolhível no desktop e em gaveta abaixo de 1280 px", () => {
    const messages: LumaChatMessage[] = [{ id: "u1", from: "user", text: "Quanto recebi?" }, answer];
    const html = view({ workspace: {}, messages });
    // Painel fora da coluna da conversa (antes ficava dentro dos 768 px).
    expect(html).toContain('data-luma-context="docked"');
    const mainStart = html.indexOf("data-luma-main");
    const composerEnd = html.indexOf("luma-privacy-note");
    const panel = html.indexOf("data-luma-context-panel");
    expect(mainStart).toBeGreaterThan(-1);
    expect(panel).toBeGreaterThan(composerEnd);
    expect(html).toContain("xl:static");
    expect(html).not.toContain("lg:static");
    expect(html).toContain('aria-label="Recolher contexto da conversa"');
    // Sem duplicar: com o painel aberto, as fontes da última resposta somem do balão no desktop.
    expect(html).toContain('class="xl:hidden" data-luma-inline-sources=""');
    expect(html).toContain("Fontes desta resposta no painel ao lado.");
    // Gaveta continua para celular e tablet.
    expect(html).toContain('aria-controls="luma-context"');
    expect(html).toContain("xl:hidden");
  });

  it("F2: respostas antigas mantêm suas fontes; só a mais recente vai para o painel", () => {
    const older: LumaChatMessage = { ...answer, id: "l1" };
    const messages: LumaChatMessage[] = [{ id: "u0", from: "user", text: "Antes" }, older, { id: "u1", from: "user", text: "Quanto recebi?" }, answer];
    const html = view({ workspace: {}, messages });
    expect(html.match(/data-luma-inline-sources=""/g)).toHaveLength(2);
    expect(html.match(/class="xl:hidden" data-luma-inline-sources=""/g)).toHaveLength(1);
  });

  it("F2: largura fluida, foco do compositor no cartão e celular preservado", () => {
    const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");
    const block = css.slice(css.indexOf("  .luma-workspace {"), css.indexOf("  .app-root.dark .luma-workspace"));
    expect(block).not.toContain("max-width: 48rem");
    expect(css).toContain(".luma-composer:focus-within");
    expect(css).toContain(".app-root .luma-composer .luma-question:focus-visible");
    expect(css).toContain("@media (min-width: 1280px)");
    expect(css).toContain("max-width: 96rem");
    // Faixa de leitura em telas largas: a pergunta não fica longe da resposta.
    expect(css).toMatch(/\.luma-thread > li \{ max-width: 52rem; margin-inline: auto; \}/);
    const html = view({ workspace: {} });
    expect(html).toContain("luma-question");
    expect(html).not.toMatch(/luma-question[^"]*focus-visible:outline-2/);
    expect(html).toContain('data-luma-context="none"');
  });

  it("preserva o mesmo símbolo orbital fora da área rolável em boas-vindas, consulta e resposta", () => {
    const messages: LumaChatMessage[] = [{ id: "u1", from: "user", text: "Quanto recebi?" }, answer];
    for (const [props, state] of [
      [{ workspace: {} }, "welcome"],
      [{ workspace: {}, messages: messages.slice(0, 1), pending: true }, "pending"],
      [{ workspace: {}, messages }, "conversation"],
    ] as const) {
      const html = view(props);
      expect(html).toContain(`data-luma-state="${state}"`);
      expect(html.match(/luma-logo-animated/g)).toHaveLength(1);
      expect(html.indexOf("data-luma-orbital-anchor")).toBeLessThan(html.indexOf("data-luma-chat"));
      expect(html).toContain('href="/executive-dashboard"');
      expect(html).toContain('aria-label="Voltar ao NexoGestão"');
      expect(html.indexOf("luma-composer")).toBeGreaterThan(html.indexOf(state === "welcome" ? "luma-empty-scroll" : "luma-thread"));
      if (state !== "welcome") expect(html).not.toContain('aria-label="Sugestões de perguntas"');
    }
    const unavailable = ssr(<LumaWorkspace><p>Chat em preparação</p></LumaWorkspace>);
    expect(unavailable).toContain("data-luma-orbital-anchor");
    expect(unavailable).toContain('aria-label="Voltar ao NexoGestão"');
  });

  it("oculta a barra móvel apenas na rota Premium da Luma, sem reservar a altura antiga", () => {
    const layout = readFileSync(new URL("../MainLayout.tsx", import.meta.url), "utf8");
    const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");
    expect(layout).toContain('const isLumaRoute = premiumSkin && isRouteActive(location, "/luma")');
    expect(layout).toContain("{isMobile && !isLumaRoute ? <MobileAppNavigation");
    expect(css).toContain("padding-bottom: max(.5rem, env(safe-area-inset-bottom, 0px))");
    expect(css).not.toContain("padding-bottom: calc(64px + env(safe-area-inset-bottom, 0px))");
  });

  it("preserva a marca estática fora da página e anima somente quando solicitado", () => {
    expect(ssr(<LumaLogo />)).not.toContain("luma-logo-animated");
    expect(ssr(<LumaLogo animated />)).toContain("luma-logo-animated");
  });
});
