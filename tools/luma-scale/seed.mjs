// L1-D1.1 — dados sintéticos para o teste de escala em pilha DESCARTÁVEL (nunca homologação/produção).
// Gera SQL (empresas, usuários, pessoas, clientes) e tokens de sessão assinados com o JWT_SECRET da
// pilha descartável. Uso: node seed.mjs <usuários> <usuários por empresa> <dir saída>
import { createHmac, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const [users = "1000", perOrg = "10", out = "."] = process.argv.slice(2);
const secret = process.env.JWT_SECRET;
if (!secret || !/disposable/.test(secret)) throw new Error("JWT_SECRET da pilha descartável obrigatório");
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const sign = (payload) => {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64(payload);
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
};
const roles = ["ADMIN", "MANAGER", "STAFF", "MANAGER", "VIEWER"];
const now = Math.floor(Date.now() / 1000);
const sql = ["BEGIN;"];
const tokens = [];
let org;
for (let n = 0; n < Number(users) + 60; n += 1) {
  if (n % Number(perOrg) === 0) {
    org = randomUUID();
    sql.push(`INSERT INTO "Organization"(id,name,slug,"requiresOnboarding") VALUES ('${org}','Escala ${n}','escala-${org}',false);`);
    for (let c = 0; c < 3; c += 1) sql.push(`INSERT INTO "Customer"(id,"orgId",name,phone,"updatedAt") VALUES ('${randomUUID()}','${org}','Cliente ${c}','119${String(n * 10 + c).padStart(8, "0")}',now());`);
  }
  const user = randomUUID();
  const person = randomUUID();
  const role = roles[n % roles.length];
  sql.push(`INSERT INTO "User"(id,email,role,active,"orgId","emailVerifiedAt","updatedAt") VALUES ('${user}','escala-${n}@example.test','${role}',true,'${org}',now(),now());`);
  sql.push(`INSERT INTO "Person"(id,name,role,"orgId","userId","updatedAt") VALUES ('${person}','Pessoa ${n}','${role}','${org}','${user}',now());`);
  tokens.push({ role, token: sign({ sub: user, sessionVersion: 0, role, orgId: org, personId: person, iat: now, exp: now + 4 * 3600 }) });
}
sql.push("COMMIT;");
writeFileSync(`${out}/seed.sql`, sql.join("\n"));
// Os 60 últimos são só para a sonda da operação principal (sem Luma).
writeFileSync(`${out}/tokens.json`, JSON.stringify({ luma: tokens.slice(0, Number(users)), probe: tokens.slice(Number(users)) }));
console.log(`seed: ${users} usuários da Luma + 60 da sonda, ${Math.ceil((Number(users) + 60) / Number(perOrg))} empresas`);
