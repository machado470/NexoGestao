import { useEffect, useRef, useState } from "react";
import { currentSessionView, reportSessionChanged, sessionViewHeaders } from "@/lib/session-view";
import { retryAfterMs, waitUntil } from "@/lib/retry-after";

export type NotificationStreamStatus = "connecting" | "connected" | "reconnecting" | "disconnected" | "unauthorized" | "forbidden" | "degraded" | "limited";
export type ParsedSseEvent = { id?: string; event: string; data: string };
const MAX_SSE_BUFFER = 256 * 1024;
const SAFE_EVENT_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_EVENT_NAME = /^[a-zA-Z0-9._-]{1,64}$/;

export function parseSseBuffer(buffer: string): { events: ParsedSseEvent[]; rest: string } {
  if (buffer.length > MAX_SSE_BUFFER) throw new Error("SSE buffer limit exceeded");
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: ParsedSseEvent[] = [];
  for (const block of blocks) {
    let id: string | undefined; let event = "message"; const data: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const separator = line.indexOf(":");
      const field = separator < 0 ? line : line.slice(0, separator);
      const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
      if (field === "id" && SAFE_EVENT_ID.test(value)) id = value;
      else if (field === "event" && SAFE_EVENT_NAME.test(value)) event = value;
      else if (field === "data") data.push(value);
    }
    if (data.length || event !== "message") events.push({ id, event, data: data.join("\n") });
  }
  return { events, rest };
}

/** Cada releitura atinge todas as abas abertas: avisos seguidos são agrupados e aba escondida espera voltar. */
export const SYNC_INTERVAL_MS = 5_000;
/** Espera pedida pelo servidor. Fica com o escopo, para remontar a tela não furar o prazo. */
type StreamGate = { until: number; status: "limited" | "degraded" };
const openGate = (): StreamGate => ({ until: 0, status: "degraded" });
type StreamListener = { onStatus: (status: NotificationStreamStatus) => void; onSynchronize: () => void };
/** Cada página monta o próprio layout. Este intervalo cobre a troca de rota sem fechar e reabrir a conexão. */
export const STREAM_LINGER_MS = 3_000;

/** Uma conexão por sessão do navegador, com quantos ouvintes o layout precisar. */
export function createNotificationStream(linger = STREAM_LINGER_MS) {
  const listeners = new Set<StreamListener>();
  let status: NotificationStreamStatus = "disconnected";
  let scope: string | null = null;
  let stop: (() => void) | null = null;
  let closing: ReturnType<typeof setTimeout> | undefined;
  let missed = false;
  let gate = openGate(); let gateScope: string | null = null;
  const setStatus = (next: NotificationStreamStatus) => { status = next; listeners.forEach(item => item.onStatus(next)); };
  const synchronize = () => { if (listeners.size) listeners.forEach(item => item.onSynchronize()); else missed = true; };
  const close = () => {
    if (closing) { clearTimeout(closing); closing = undefined; }
    stop?.(); stop = null; scope = null; missed = false; status = "disconnected";
  };
  return {
    subscribe(nextScope: string, listener: StreamListener) {
      // Outra pessoa ou empresa nunca herda a conexão anterior.
      if (scope !== null && scope !== nextScope) close();
      if (closing) { clearTimeout(closing); closing = undefined; }
      listeners.add(listener);
      // Sessão recusada (401/403) encerra o laço: uma nova montagem tenta de novo, como antes.
      if (stop && (status === "unauthorized" || status === "forbidden")) { stop(); stop = null; }
      if (!stop) {
        if (gateScope !== nextScope) { gate = openGate(); gateScope = nextScope; }
        scope = nextScope; stop = openStream(setStatus, synchronize, gate);
      }
      else {
        listener.onStatus(status);
        if (missed) { missed = false; listener.onSynchronize(); }
      }
      return (immediate = false) => {
        listeners.delete(listener);
        if (listeners.size) return;
        if (immediate) close();
        else closing = setTimeout(close, linger);
      };
    },
  };
}
const sharedStream = createNotificationStream();

function openStream(setStatus: (status: NotificationStreamStatus) => void, synchronize: () => void, gate: StreamGate): () => void {
  const lifecycle = new AbortController(); let active: AbortController | null = null;
  let lastEventId: string | undefined; let attempt = 0; let syncTimer: ReturnType<typeof setTimeout> | undefined;
  const seen = new Set<string>();
  let lastSync = Number.NEGATIVE_INFINITY;
  const coalescedSync = () => {
    if (syncTimer || document.visibilityState === "hidden") return; // voltar à aba sempre sincroniza
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      if (document.visibilityState === "hidden") return;
      lastSync = Date.now(); synchronize();
    }, Math.max(150, lastSync + SYNC_INTERVAL_MS - Date.now()));
  };
  const wait = (ms: number) => new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms); lifecycle.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  const online = () => new Promise<void>(resolve => {
    if (navigator.onLine) return resolve();
    const finish = () => { window.removeEventListener("online", finish); lifecycle.signal.removeEventListener("abort", finish); resolve(); };
    window.addEventListener("online", finish, { once: true }); lifecycle.signal.addEventListener("abort", finish, { once: true });
  });
  const run = async () => {
    while (!lifecycle.signal.aborted) {
      await online(); if (lifecycle.signal.aborted) break;
      if (gate.until > Date.now()) { setStatus(gate.status); await waitUntil(gate.until, lifecycle.signal); continue; }
      let failure: NotificationStreamStatus = "degraded";
      setStatus(attempt ? "reconnecting" : "connecting"); active = new AbortController();
      const abortActive = () => active?.abort(); lifecycle.signal.addEventListener("abort", abortActive, { once: true });
      try {
        const response = await fetch("/api/notifications/stream", { credentials: "same-origin", signal: active.signal,
          headers: { ...sessionViewHeaders([{ path: "stream", context: { sessionView: currentSessionView() } }]), ...(lastEventId ? { "Last-Event-ID": lastEventId } : {}) } });
        if (response.status === 412) { setStatus("unauthorized"); reportSessionChanged(); return; }
        if (response.status === 401) { setStatus("unauthorized"); return; }
        if (response.status === 403) { setStatus("forbidden"); return; }
        if (response.status === 429 || response.status === 503) {
          failure = gate.status = response.status === 429 ? "limited" : "degraded";
          const asked = retryAfterMs(response.headers.get("Retry-After"));
          // O acréscimo só soma: nenhuma tentativa antecipa o prazo do servidor. Sem prazo, vale a espera crescente.
          if (asked !== null) { attempt++; gate.until = Date.now() + asked + Math.round(Math.random() * Math.min(5_000, asked * 0.1)); continue; }
        }
        if (!response.ok || !response.body) throw new Error("stream unavailable");
        setStatus("connected"); let receivedEvent = false; let buffer = ""; const reader = response.body.getReader(); const decoder = new TextDecoder();
        try { while (!lifecycle.signal.aborted) {
          const chunk = await reader.read(); if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true }); const parsed = parseSseBuffer(buffer); buffer = parsed.rest;
          for (const event of parsed.events) {
            receivedEvent = true;
            if (event.id) lastEventId = event.id;
            if (event.event === "ready") continue;
            if (event.event === "notification.created") {
              if (event.id && seen.has(event.id)) continue;
              if (event.id) { seen.add(event.id); if (seen.size > 500) seen.delete(seen.values().next().value!); }
              coalescedSync();
            } else if (event.event === "resync") coalescedSync();
          }
        } } finally { await reader.cancel().catch(() => undefined); }
        if (receivedEvent) attempt = 0;
      } catch { if (!lifecycle.signal.aborted) setStatus(failure); }
      finally { lifecycle.signal.removeEventListener("abort", abortActive); active = null; }
      if (lifecycle.signal.aborted) break;
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempt++, 5));
      await wait(Math.round(delay * (0.8 + Math.random() * 0.4)));
    }
  };
  const onVisible = () => { if (document.visibilityState === "visible") coalescedSync(); };
  document.addEventListener("visibilitychange", onVisible); void run();
  return () => { lifecycle.abort(); active?.abort(); if (syncTimer) clearTimeout(syncTimer); document.removeEventListener("visibilitychange", onVisible); };
}

/** `scope` identifica a sessão (usuário e empresa). */
export function useNotificationStream(enabled: boolean, onSynchronize: () => void, scope = "session") {
  const [status, setStatus] = useState<NotificationStreamStatus>("disconnected");
  const synchronize = useRef(onSynchronize); synchronize.current = onSynchronize;
  const stillEnabled = useRef(enabled); stillEnabled.current = enabled;
  useEffect(() => {
    if (!enabled) { setStatus("disconnected"); return; }
    const release = sharedStream.subscribe(scope, { onStatus: setStatus, onSynchronize: () => synchronize.current() });
    // Sair da conta desliga na hora; trocar de página espera a próxima montagem.
    return () => release(!stillEnabled.current);
  }, [enabled, scope]);
  return status;
}
