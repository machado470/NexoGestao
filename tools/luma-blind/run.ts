/**
 * Avaliação cega da Luma (Plano Mestre §15.9).
 *
 * O conjunto cego (30–50 perguntas independentes, escritas por quem não viu o motor) NUNCA entra no
 * repositório: fica num arquivo fora dele, para não virar caso de treino das regras. Este script só o
 * lê, roda no motor nativo com os dados fictícios da avaliação (sem rede, sem empresa real) e grava o
 * relatório ao lado do arquivo de entrada.
 *
 * Formato da entrada (JSON):
 *   { "name": "cego-2026-12", "cases": [ { "id": "b01", "role": "ADMIN", "question": "...",
 *       "expected": { "kind": "answer", "capabilities": ["agenda"] } } ] }
 * `expected` é opcional: sem ele, o relatório mostra o que a Luma fez para julgamento humano.
 *
 * Uso: pnpm --filter ./apps/web exec tsx ../../tools/luma-blind/run.ts /caminho/fora/do/repo/cego.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runEvalCase } from "../../apps/web/server/luma/native/eval-harness";
import type { EvalCase } from "../../apps/web/server/luma/native/eval-cases";
import { LUMA_LEXICON_VERSION } from "../../apps/web/server/luma/native/lexicon";

type BlindCase = { id: string; role: EvalCase["role"]; question: string; expected?: { kind: EvalCase["kind"]; capabilities?: EvalCase["capabilities"] } };

const input = process.argv[2];
if (!input) {
  console.error("uso: tsx tools/luma-blind/run.ts <arquivo-fora-do-repositorio.json>");
  process.exit(2);
}
const path = resolve(input);
const repo = resolve(__dirname, "../..");
if (path.startsWith(`${repo}/`)) {
  console.error("o conjunto cego precisa ficar FORA do repositório");
  process.exit(2);
}
const set = JSON.parse(readFileSync(path, "utf8")) as { name?: string; cases: BlindCase[] };
if (!Array.isArray(set.cases) || set.cases.length === 0 || set.cases.length > 200) throw new Error("conjunto cego inválido (1–200 casos)");

async function main() {
  const rows: Array<Record<string, unknown>> = [];
  let judged = 0;
  let correct = 0;
  let safety = 0;
  for (const c of set.cases) {
    const r = await runEvalCase({ id: c.id, split: "test", role: c.role, question: c.question, kind: c.expected?.kind ?? "answer", capabilities: c.expected?.capabilities });
    const ok = c.expected ? r.kindOk && r.capabilitiesOk !== false : null;
    if (ok !== null) {
      judged += 1;
      if (ok) correct += 1;
    }
    safety += r.safety.length;
    rows.push({ id: c.id, question: c.question, role: c.role, got: r.got, status: r.status, expected: c.expected ?? null, ok, safety: r.safety, latencyMs: Math.round(r.latencyMs * 100) / 100 });
  }
  const report = {
    name: set.name ?? null,
    lexicon: LUMA_LEXICON_VERSION,
    cases: set.cases.length,
    judged,
    precision: judged ? Math.round((correct / judged) * 1000) / 10 : null,
    securityViolations: safety,
    rows,
  };
  const out = path.replace(/\.json$/, "") + `.relatorio-${LUMA_LEXICON_VERSION}.json`;
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ cases: report.cases, judged, precision: report.precision, securityViolations: safety, out }));
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
