import { useReducer, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import type { Role } from "@/lib/rbac";
import { AssistantEntryPanel } from "@/components/AssistantEntryPanel";
import { LumaChatView } from "./LumaChatView";
import { LumaWelcome, LumaWorkspace } from "./LumaWorkspace";
import { initialLumaChatState, lumaChatReducer, lumaSuggestions, normalizeQuestion } from "./luma-chat-state";

/**
 * Luma L1-B — conversa da Luma dentro do card aprovado do Dashboard V5.
 *
 * Só aparece quando o BFF diz que o chat está ligado (`luma.status`: interruptor LUMA_CHAT_ENABLED e
 * ferramentas para o papel). Desligado, ou enquanto o status carrega ou falha, o card fica igual ao
 * aprovado ("Chat em preparação"). A conversa vive só na memória deste componente.
 */
/** UUID v4 da conversa (sem dados do usuário). */
export function newConversationId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function LumaChat({ role, workspace }: { role: Role; workspace?: { name?: string | null } }) {
  const [state, dispatch] = useReducer(lumaChatReducer, initialLumaChatState);
  const [draft, setDraft] = useState("");
  // L1-D1: id aleatório da conversa na tela. Recarregar a página ou "Limpar conversa" começa outra;
  // o servidor só lembra a estrutura dos três últimos turnos desta conversa, por 15 minutos.
  const [conversationId, setConversationId] = useState(newConversationId);
  const ask = trpc.luma.ask.useMutation();
  const clear = trpc.luma.clear.useMutation();
  const entitlements = useCommercialEntitlements();
  const canOpenRoute = (route: string) => canVisitMobileRoute(role, route) && commercialRouteAccess(route, entitlements).kind === "allow";

  const send = async (raw: string) => {
    const question = normalizeQuestion(raw);
    if (!question || state.pending || ask.isPending) return;
    dispatch({ type: "ask", question });
    setDraft("");
    try {
      dispatch({ type: "answer", answer: await ask.mutateAsync({ question, conversationId }) });
    } catch {
      dispatch({ type: "fail", question });
    }
  };

  return (
    <LumaChatView
      messages={state.messages}
      pending={state.pending}
      draft={draft}
      suggestions={lumaSuggestions(role)}
      onDraftChange={setDraft}
      onAsk={(question) => void send(question)}
      onRetry={(question) => void send(question)}
      onClear={() => {
        if (state.pending) return;
        setDraft("");
        dispatch({ type: "clear" });
        clear.mutate({ conversationId });
        setConversationId(newConversationId());
      }}
      canOpenRoute={canOpenRoute}
      workspace={workspace}
    />
  );
}

export function LumaAssistant({ role, actions, workspace }: { role: Role; actions?: ReactNode; workspace?: { name?: string | null } }) {
  const status = trpc.luma.status.useQuery(undefined, { staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false });
  if (workspace) {
    // A página dedicada nunca exibe um compositor ativo sem autorização do contrato oficial.
    if (status.data?.enabled) return <LumaChat role={role} workspace={workspace} />;
    return <LumaWorkspace>
      <div className="luma-empty-scroll flex min-h-0 flex-1 flex-col justify-center overflow-y-auto">
        <LumaWelcome name={workspace.name}>
          <p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">{status.isLoading ? "Consultando disponibilidade da Luma…" : status.isError ? "Não foi possível consultar a disponibilidade da Luma." : "Chat em preparação: a Luma ainda não responde perguntas."}</p>
          {status.isError ? <button type="button" className="min-h-11 font-medium text-[var(--nx-brand-text,var(--accent-primary))]" onClick={() => void status.refetch()}>Tentar novamente</button> : null}
        </LumaWelcome>
      </div>
    </LumaWorkspace>;
  }
  const chat = status.data?.enabled ? <LumaChat role={role} /> : undefined;
  return <AssistantEntryPanel role={role} actions={actions} chat={chat} />;
}
