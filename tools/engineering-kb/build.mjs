#!/usr/bin/env node
/**
 * Luma Engenharia (L2) — fundação da base de conhecimento técnico (Plano Mestre §15.9).
 *
 * Gera `docs/engineering-kb/kb.json` a partir do PRÓPRIO repositório, sem rede e sem IA:
 * arquitetura do monorepo, módulos da API e suas dependências, rotas (inventário de permissões já
 * auditado), modelos e migrações do banco, telas do cliente, variáveis de ambiente (SÓ OS NOMES),
 * testes, workflows de CI, ADRs e as etapas do Plano Mestre.
 *
 * Toda entrada traz a fonte (arquivo e linha) e o commit em que a fonte mudou pela última vez.
 * O estado de cada item segue a taxonomia planejado → implementado → implantado → habilitado →
 * validado: o código só prova "implementado"; implantado/habilitado/validado vêm de
 * `docs/engineering-kb/status.json`, mantido por pessoas, sempre com evidência.
 *
 * Segurança: nunca lê arquivos .env, segredos ou valores de variáveis; só nomes. Arquivos de
 * credencial conhecidos ficam fora da varredura.
 *
 * Uso:
 *   node tools/engineering-kb/build.mjs           # regenera o kb.json
 *   node tools/engineering-kb/build.mjs --check   # CI: falha se o kb.json estiver velho ou se houver divergências novas
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

export const KB_SCHEMA_VERSION = 1;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT_DIR = join(ROOT, "docs", "engineering-kb");
const OUT = join(OUT_DIR, "kb.json");
const STATUS = join(OUT_DIR, "status.json");
export const KB_STATES = ["planejado", "implementado", "implantado", "habilitado", "validado"];

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".turbo", "__snapshots__"]);
/** Nunca abertos: credenciais e configurações privadas. */
const FORBIDDEN = /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|credentials.*\.json|secrets?\..*)$/i;
const SECRET_NAME = /(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_KEY|_KEY$|CREDENTIAL|DSN|DATABASE_URL|REDIS_URL|WEBHOOK_SIGNING)/;

const rel = (p) => relative(ROOT, p).split("\\").join("/");
const read = (p) => {
  if (FORBIDDEN.test(rel(p))) throw new Error(`arquivo proibido: ${rel(p)}`);
  return readFileSync(p, "utf8");
};

function walk(dir, accept, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walk(p, accept, out);
    else if (!FORBIDDEN.test(rel(p)) && accept(p)) out.push(p);
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/** Último commit que mudou cada arquivo (uma passada só pelo histórico). */
function lastCommits() {
  const map = new Map();
  try {
    const log = execFileSync("git", ["log", "--format=@%h", "--name-only", "--no-renames", "-n", "4000"], { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    let current = null;
    for (const line of log.split("\n")) {
      if (line.startsWith("@")) current = line.slice(1);
      else if (line && current && !map.has(line)) map.set(line, current);
    }
  } catch {
    /* sem git: commits ficam nulos */
  }
  return map;
}

export function buildKb() {
  const commits = lastCommits();
  const src = (path, line) => ({ path, line: line ?? null, commit: commits.get(path) ?? null });
  const items = [];
  const add = (kind, id, data, source, state = "implementado") => items.push({ kind, id, state, ...data, source });

  // 1. Monorepo: pacotes do workspace.
  for (const base of ["apps", "packages"]) {
    for (const name of existsSync(join(ROOT, base)) ? readdirSync(join(ROOT, base)).sort() : []) {
      const pkg = join(ROOT, base, name, "package.json");
      if (!existsSync(pkg)) continue;
      const json = JSON.parse(read(pkg));
      add("pacote", `${base}/${name}`, { name: json.name ?? name, scripts: Object.keys(json.scripts ?? {}).sort() }, src(rel(pkg)));
    }
  }

  // 2. Módulos da API e dependências entre módulos (imports: [...] do @Module).
  for (const file of walk(join(ROOT, "apps/api/src"), (p) => p.endsWith(".module.ts"))) {
    const text = read(file);
    const m = /export class (\w+Module)\b/.exec(text);
    if (!m) continue;
    const importsBlock = /imports:\s*\[([\s\S]*?)\]/.exec(text)?.[1] ?? "";
    const deps = [...new Set([...importsBlock.matchAll(/\b([A-Z]\w*Module)\b/g)].map((x) => x[1]))].filter((d) => d !== m[1]).sort();
    const controllers = [...new Set([...(/controllers:\s*\[([\s\S]*?)\]/.exec(text)?.[1] ?? "").matchAll(/\b(\w+Controller)\b/g)].map((x) => x[1]))].sort();
    add("modulo_api", m[1], { dependsOn: deps, controllers }, src(rel(file), lineOf(text, m.index)));
  }

  // 3. Rotas da API: o inventário de permissões (snapshot auditado pelos testes da API).
  const inventory = join(ROOT, "apps/api/src/auth/__snapshots__/permissions-inventory.spec.ts.snap");
  if (existsSync(inventory)) {
    const text = readFileSync(inventory, "utf8");
    const re = /^\s*"?((GET|POST|PUT|PATCH|DELETE) \/[^"\s|]*)[^\n]*$/gm;
    let r;
    while ((r = re.exec(text))) add("rota_api", r[1], { access: r[0].trim().replace(/^"|",?$/g, "").slice(r[1].length).trim() || null }, src(rel(inventory), lineOf(text, r.index)));
  }

  // 4. Banco: modelos do Prisma e migrações.
  const schema = join(ROOT, "prisma/schema.prisma");
  if (existsSync(schema)) {
    const text = read(schema);
    for (const m of text.matchAll(/^model (\w+) \{/gm)) add("modelo_banco", m[1], {}, src(rel(schema), lineOf(text, m.index)));
    for (const m of text.matchAll(/^enum (\w+) \{/gm)) add("enum_banco", m[1], {}, src(rel(schema), lineOf(text, m.index)));
  }
  const migDir = join(ROOT, "prisma/migrations");
  for (const name of existsSync(migDir) ? readdirSync(migDir).filter((n) => statSync(join(migDir, n)).isDirectory()).sort() : []) {
    add("migracao", name, {}, src(`prisma/migrations/${name}/migration.sql`));
  }

  // 5. Telas do cliente (rotas do App.tsx).
  const app = join(ROOT, "apps/web/client/src/App.tsx");
  if (existsSync(app)) {
    const text = read(app);
    for (const m of text.matchAll(/<Route path="([^"]+)"\s+component=\{(\w+)\}/g)) add("tela_web", m[1], { component: m[2] }, src(rel(app), lineOf(text, m.index)));
  }

  // 6. Variáveis de ambiente: SÓ o nome e onde é lida. Nomes de segredo ficam marcados.
  const envSeen = new Map();
  for (const file of walk(join(ROOT, "apps"), (p) => /\.(ts|tsx|mjs|js)$/.test(p) && !/\.(test|spec)\.(ts|tsx)$/.test(p))) {
    const text = read(file);
    for (const m of text.matchAll(/(?:process\.env|env)(?:\.|\[["'])([A-Z][A-Z0-9_]{2,})/g)) {
      if (envSeen.has(m[1])) continue;
      envSeen.set(m[1], src(rel(file), lineOf(text, m.index)));
    }
  }
  for (const [name, source] of [...envSeen].sort(([a], [b]) => a.localeCompare(b))) add("variavel_ambiente", name, { sensitive: SECRET_NAME.test(name), flag: /(_ENABLED|_MODE|^FEATURE_|_FLAG)$/.test(name) || /^FEATURE_/.test(name) }, source);

  // 7. Testes por pacote.
  for (const base of ["apps/api", "apps/web", "packages/common"]) {
    const files = walk(join(ROOT, base), (p) => /\.(test|spec)\.(ts|tsx|mjs)$/.test(p));
    add("testes", base, { files: files.length }, src(base));
  }

  // 8. CI, infraestrutura e ambientes.
  for (const file of walk(join(ROOT, ".github/workflows"), (p) => /\.ya?ml$/.test(p))) {
    const text = read(file);
    const name = /^name:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? rel(file);
    const jobs = [...text.matchAll(/^ {2}([a-z0-9_-]+):\s*$/gm)].map((m) => m[1]);
    add("workflow_ci", rel(file), { name, jobs }, src(rel(file)));
  }
  for (const f of ["railway.json", "Dockerfile", "docker-compose.yml", "docker-compose.staging.yml", "docker-compose.prod.yml"]) if (existsSync(join(ROOT, f))) add("infra", f, {}, src(f));

  // 9. ADRs e documentos de arquitetura.
  for (const file of walk(join(ROOT, "docs/architecture"), (p) => p.endsWith(".md"))) {
    const text = read(file);
    add("adr", rel(file), { title: /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? null }, src(rel(file)));
  }

  // 10. Plano Mestre: seções e as etapas da Luma (tabela §15.1).
  const plan = join(ROOT, "docs/product/PLANO_MESTRE_NEXO.md");
  if (existsSync(plan)) {
    const text = read(plan);
    for (const m of text.matchAll(/^(##|###) (\d+(?:\.\d+)?\.? .+)$/gm)) add("plano_mestre", m[2].trim(), {}, src(rel(plan), lineOf(text, m.index)), "planejado");
  }

  // Estados acima de "implementado" vêm de pessoas, com evidência.
  const status = existsSync(STATUS) ? JSON.parse(readFileSync(STATUS, "utf8")) : { entries: [] };
  const byKey = new Map(items.map((it) => [`${it.kind}:${it.id}`, it]));
  const divergences = [];
  for (const entry of status.entries ?? []) {
    const it = byKey.get(`${entry.kind}:${entry.id}`);
    if (!KB_STATES.includes(entry.state) || !entry.evidence) {
      divergences.push({ type: "status_invalido", ref: `${entry.kind}:${entry.id}` });
      continue;
    }
    if (!it) {
      divergences.push({ type: "status_sem_item_no_codigo", ref: `${entry.kind}:${entry.id}` });
      continue;
    }
    it.state = entry.state;
    it.evidence = entry.evidence;
    if (entry.environment) it.environment = entry.environment;
  }

  // Divergências: documentos que citam arquivos do repositório que não existem mais.
  for (const file of walk(join(ROOT, "docs"), (p) => p.endsWith(".md") && !rel(p).startsWith("docs/archive/"))) {
    const text = read(file);
    for (const m of text.matchAll(/`((?:apps|packages|prisma|tools|docs|infra|scripts)\/[A-Za-z0-9_./-]+\.[a-z]{2,5})`/g)) {
      if (!existsSync(join(ROOT, m[1]))) divergences.push({ type: "documento_cita_arquivo_inexistente", ref: m[1], source: { path: rel(file), line: lineOf(text, m.index) } });
    }
  }

  items.sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind.localeCompare(b.kind)));
  divergences.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const counts = {};
  for (const it of items) counts[it.kind] = (counts[it.kind] ?? 0) + 1;
  const body = { schemaVersion: KB_SCHEMA_VERSION, states: KB_STATES, counts, items, divergences };
  return { ...body, contentDigest: digest(stripCommits(body)) };
}

/** Comparação sem os commits (o commit da fonte muda quando o próprio kb.json é commitado junto). */
export function stripCommits(kb) {
  return JSON.parse(JSON.stringify(kb, (k, v) => (k === "commit" || k === "contentDigest" ? undefined : v)));
}
const digest = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

function main() {
  const kb = buildKb();
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT)) {
      console.error("engineering-kb: docs/engineering-kb/kb.json não existe; rode node tools/engineering-kb/build.mjs");
      process.exit(1);
    }
    const committed = JSON.parse(readFileSync(OUT, "utf8"));
    if (committed.contentDigest !== kb.contentDigest) {
      console.error(`engineering-kb: kb.json desatualizado (commitado ${committed.contentDigest}, atual ${kb.contentDigest}). Rode node tools/engineering-kb/build.mjs e commite.`);
      process.exit(1);
    }
    console.log(`engineering-kb: atualizado (${kb.items.length} itens, ${kb.divergences.length} divergências registradas)`);
    return;
  }
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(kb, null, 1)}\n`);
  console.log(`engineering-kb: ${kb.items.length} itens, ${kb.divergences.length} divergências → ${rel(OUT)}`);
  console.log(JSON.stringify(kb.counts));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
