import { useReducer, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { canVisitMobileRoute } from "@/lib/mobile-navigation";
import { useCommercialEntitlements } from "@/lib/commercial-module-gate";
import { commercialRouteAccess } from "@/lib/commercial-route-access";
import type { Role } from "@/lib/rbac";
import { AssistantEntryPanel } from "@/components/AssistantEntryPanel";
import { LumaChatView } from "./LumaChatView";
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

function LumaChat({ role }: { role: Role }) {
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
        dispatch({ type: "clear" });
        clear.mutate({ conversationId });
        setConversationId(newConversationId());
      }}
      canOpenRoute={canOpenRoute}
    />
  );
}

export function LumaAssistant({ role, actions }: { role: Role; actions?: ReactNode }) {
  const status = trpc.luma.status.useQuery(undefined, { staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false });
  const chat = status.data?.enabled ? <LumaChat role={role} /> : undefined;
  return <AssistantEntryPanel role={role} actions={actions} chat={chat} />;
}
