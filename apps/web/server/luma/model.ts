/**
 * Luma L1-A — adaptador do provedor de IA (Forge, `_core/llm.ts`).
 *
 * Só é chamado quando `LUMA_CHAT_ENABLED=true` e os limites permitem (ver `engine.ts`).
 * Erros do provedor não chegam ao navegador: o fluxo da Luma os transforma em "indisponível".
 */
import { invokeLLM, type InvokeResult } from "../_core/llm";
import type { LumaModel, LumaModelResult } from "./engine-model";

function textOf(result: InvokeResult): string {
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (part && part.type === "text" ? part.text : "")).join("");
  }
  return "";
}

export const forgeLumaModel: LumaModel = {
  async complete({ messages, tools, maxOutputTokens, timeoutMs }): Promise<LumaModelResult> {
    const result = await invokeLLM({
      messages,
      ...(tools?.length
        ? {
            tools: tools.map((t) => ({
              type: "function" as const,
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
            toolChoice: "auto" as const,
          }
        : {}),
      maxTokens: maxOutputTokens,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const calls = result?.choices?.[0]?.message?.tool_calls ?? [];
    return {
      text: textOf(result),
      toolCalls: calls.map((c) => ({ name: c.function?.name ?? "", arguments: c.function?.arguments ?? "" })),
      totalTokens: result?.usage?.total_tokens ?? 0,
    };
  },
};
