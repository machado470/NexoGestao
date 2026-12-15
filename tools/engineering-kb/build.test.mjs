// node --test tools/engineering-kb/ — garantias de segurança e formato da base técnica (§15.9).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildKb, KB_STATES, stripCommits } from "./build.mjs";

const kb = buildKb();

test("toda entrada tem fonte e estado da taxonomia", () => {
  for (const it of kb.items) {
    assert.ok(it.source?.path, `${it.kind}:${it.id} sem fonte`);
    assert.ok(KB_STATES.includes(it.state), `${it.kind}:${it.id} estado inválido`);
  }
});

test("variáveis de ambiente: só nomes, nunca valores; nomes de segredo marcados", () => {
  const envs = kb.items.filter((i) => i.kind === "variavel_ambiente");
  assert.ok(envs.length > 0);
  for (const e of envs) {
    assert.match(e.id, /^[A-Z][A-Z0-9_]+$/);
    assert.deepEqual(Object.keys(e).sort(), ["flag", "id", "kind", "sensitive", "source", "state"].concat(e.evidence ? ["evidence"] : [], e.environment ? ["environment"] : []).sort());
  }
  for (const name of ["JWT_SECRET", "DATABASE_URL"]) {
    const e = envs.find((x) => x.id === name);
    if (e) assert.equal(e.sensitive, true, name);
  }
});

test("nenhum arquivo de credencial entra na base", () => {
  const text = JSON.stringify(kb);
  assert.doesNotMatch(text, /"path":"[^"]*\.env(\.[^"]*)?"/);
  assert.doesNotMatch(text, /-----BEGIN [A-Z ]*PRIVATE KEY-----/);
});

test("é determinística (sem os commits)", () => {
  assert.deepEqual(stripCommits(buildKb()), stripCommits(kb));
});

test("estado acima de implementado só com evidência", () => {
  for (const it of kb.items) if (["implantado", "habilitado", "validado"].includes(it.state)) assert.ok(it.evidence, `${it.kind}:${it.id}`);
});
