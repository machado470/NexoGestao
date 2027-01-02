// Pilha local descartável, dois BFFs com admissão ativa e Redis compartilhado.
// Usar este mesmo arquivo via --import apenas no BFF 3011. O atraso força
// a espera da sétima pergunta, sem simular a resposta nem dispensar /me.
import { sessionHeaders } from "./session.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

if (import.meta.url !== pathToFileURL(process.argv[1]).href) {
  assert.equal(process.env.WEB_PORT, "3011");
  assert.equal(process.env.NODE_ENV, "development");
  const original = globalThis.fetch;
  let held = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input) === "http://127.0.0.1:3000/v1/me?view=luma" && held < 6) {
      held++;
      await sleep(1000);
    }
    return original(input, init);
  };
} else {
  const { luma } = JSON.parse(readFileSync(process.env.TOKENS ?? "/work/tokens.json", "utf8"));
  const conversationId = randomUUID();
  async function post(port, procedure, index, body) {
    const res = await fetch(`http://127.0.0.1:${port}/api/trpc/luma.${procedure}`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { ...sessionHeaders(luma[index].token), "content-type": "application/json" },
      body: JSON.stringify({ json: body }),
    });
    assert.equal(res.status, 200);
    return (await res.json()).result.data.json;
  }
  const question = "como está a agenda de hoje?";
  const active = Promise.all([10, 20, 30, 40, 50, 60].map(i => post(3011, "ask", i, { question })));
  await sleep(100);
  const queued = post(3011, "ask", 70, { question, conversationId });
  await sleep(100);
  const cleared = await post(3010, "clear", 70, { conversationId });
  assert.equal(cleared.cleared, true);
  const answer = await queued;
  assert.equal(answer.status, "unavailable");
  assert.equal(answer.sources.length, 0);
  assert.equal((await active).filter(a => a.status === "answered").length, 6);
  const fresh = await post(3011, "ask", 70, { question, conversationId });
  assert.equal(fresh.status, "answered");
  console.log(JSON.stringify({ answered: 6, cleared: true, queued: answer.status, fresh: fresh.status }));
}
