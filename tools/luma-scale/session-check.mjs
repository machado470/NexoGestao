// Somente a massa local de seed.mjs. As alterações não saem da transação.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
// LUMA_API_DIR aponta a árvore compilada do ensaio (worktree); sem ela, a do próprio checkout.
const apiDir = process.env.LUMA_API_DIR ? pathToFileURL(process.env.LUMA_API_DIR.replace(/\/?$/, "/")) : new URL("../../apps/api/", import.meta.url);
const require = createRequire(new URL("package.json", apiDir));
const { PrismaClient } = require("@prisma/client");
const { validatePersistedSession } = require("./dist/auth/persisted-session.js");
assert.ok(URL.canParse(process.env.DATABASE_URL), "URL da pilha local inválida");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.protocol, "postgresql:");
assert.equal(url.port, "55439");
assert.equal(url.search, "");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/nexo_scale");
assert.equal(url.username, "nexo_scale");
assert.equal(process.env.NODE_ENV, "development");
const db = new PrismaClient();
const rollback = new Error("rollback");
try {
  await db.$transaction(async tx => {
    const user = await tx.user.findUniqueOrThrow({
      where: { email: "escala-0@example.test" },
      select: { id: true, orgId: true, role: true, sessionVersion: true, person: { select: { id: true } } },
    });
    const { id: sub, orgId, role, sessionVersion, person } = user;
    const claims = { sub, orgId, role, personId: person.id, sessionVersion, exp: 1900000000 };
    const check = (patch = {}) => validatePersistedSession(tx, { ...claims, ...patch });
    const denied = promise => assert.rejects(promise, e => e.getStatus?.() === 401);
    // F2 · Lote 12.1: a validação passa a marcar `activeVerified: true` (o ActiveUserGuard não consulta de novo).
    // A identidade continua exatamente a mesma; versões anteriores não trazem a marca.
    const { activeVerified, ...identity } = await check();
    assert.ok(activeVerified === undefined || activeVerified === true, "Marca de validação inesperada");
    assert.ok(isDeepStrictEqual(identity, { ...claims, userId: sub }), "Identidade divergente");
    for (const patch of [{ personId: undefined }, { personId: "other" }, { role: "other" },
      { orgId: "other" }, { sessionVersion: sessionVersion + 1 }]) await denied(check(patch));
    await tx.person.update({ where: { id: person.id }, data: { active: false } });
    await denied(check());
    await tx.person.update({ where: { id: person.id }, data: { active: true } });
    await tx.user.update({ where: { id: sub }, data: { active: false } });
    await denied(check());
    await tx.user.update({ where: { id: sub }, data: { active: true, sessionVersion: { increment: 1 } } });
    await denied(check());
    throw rollback;
  });
  assert.fail("rollback ausente");
} catch (error) {
  if (error !== rollback) throw error;
  const restored = await db.user.findUniqueOrThrow({
    where: { email: "escala-0@example.test" },
    select: { active: true, sessionVersion: true, person: { select: { active: true } } },
  });
  assert.ok(restored.active && restored.person?.active && restored.sessionVersion === 0);
  console.log("Sessão válida equivalente e oito recusas verificadas, transação revertida.");
} finally {
  await db.$disconnect();
}
