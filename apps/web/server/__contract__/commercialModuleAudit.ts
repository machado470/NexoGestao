/**
 * Lote E — auditoria das dependências entre módulos (somente análise estática, sem efeito).
 *
 * Liga, sem um segundo mapa:
 *   rota do web (`App.tsx`) → página → componentes e hooks importados → chamadas `trpc.*`
 *   → procedimento do BFF → rota da API (analisador do contrato BFF → API, C8)
 *   → área comercial da API (`classifyRoutePath`, a mesma regra do MOD-03a).
 *
 * O resultado diz quais áreas de **outros módulos** cada tela de módulo consulta. Com as
 * restrições ligadas (MOD-03b), cada uma delas seria uma chamada recusada se o módulo de
 * destino não estiver contratado e não fizer parte de `requires`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type TrpcUsage = { procedure: string; file: string };

const WEB_SRC = path.resolve(__dirname, "..", "..", "client", "src");

function read(file: string) {
  return readFileSync(file, "utf8");
}

export type RoutePage = { file: string; exportName: string | null } | { alias: string };

/**
 * Rota do web → página (`<Route path component={XRoute}>`, `lazyProtectedPage(XPage)`,
 * `financeAreaPage(XPage, path, permission)` (wrapper de navegação financeira sem consultas de página),
 * `lazy(() => import("./pages/X"))`, com ou sem `.then(m => ({ default: m.Nome }))`).
 * Rotas que só redirecionam (`LegacyAliasRoute`) devolvem o destino.
 */
export function routePages(appSource: string): Map<string, RoutePage> {
  const lazyImports = new Map<string, { file: string; exportName: string | null }>();
  for (const m of appSource.matchAll(/const (\w+) = lazy\(\(\) => import\(["']\.\/([^"']+)["']\)(?:\.then\(m => \(\{ default: m\.(\w+) \}\)\))?\)/g)) {
    lazyImports.set(m[1], { file: m[2], exportName: m[3] ?? null });
  }
  const routeComponents = new Map<string, string>();
  for (const m of appSource.matchAll(/const (\w+) = (?:lazyProtectedPage|financeAreaPage)\((\w+)\s*,/g)) routeComponents.set(m[1], m[2]);
  const pages = new Map<string, RoutePage>();
  for (const m of appSource.matchAll(/<Route\s+path="([^"]+)"\s+component=\{(\w+)\}/g)) {
    const page = routeComponents.get(m[2]);
    const target = page ? lazyImports.get(page) : undefined;
    if (target) pages.set(m[1], target);
  }
  for (const m of appSource.matchAll(/<Route\s+path="([^"]+)"\s+component=\{\(\) => \(\s*<LegacyAliasRoute\s+targetPath="([^"]+)"/g)) {
    pages.set(m[1], { alias: m[2] });
  }
  return pages;
}

function resolveImport(fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(WEB_SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(fromFile), spec);
  else return null;
  for (const candidate of [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts")]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }
  return null;
}

const TRPC_CALL = /\btrpc\.([\w.]+?)\.(?:useQuery|useMutation|useInfiniteQuery|useSuspenseQuery|useQueries)\b/g;

/** Declarações de primeiro nível (`function`, `const`, `class`, exportadas ou não) e o texto de cada uma. */
function topLevelDeclarations(source: string): Map<string, string> {
  const starts = [...source.matchAll(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)];
  const declarations = new Map<string, string>();
  starts.forEach((match, i) => {
    const end = i + 1 < starts.length ? starts[i + 1].index! : source.length;
    declarations.set(match[1], source.slice(match.index!, end));
  });
  return declarations;
}

/**
 * Trecho do arquivo alcançável a partir das declarações `names` (páginas agrupadas em um arquivo):
 * as próprias declarações e, recursivamente, as outras declarações de primeiro nível que elas usam.
 */
function reachableSegment(source: string, names: readonly string[]): string | null {
  const declarations = topLevelDeclarations(source);
  const pending = names.filter(name => declarations.has(name));
  if (pending.length === 0) return null;
  const included = new Set<string>();
  while (pending.length) {
    const name = pending.pop()!;
    if (included.has(name)) continue;
    included.add(name);
    const text = declarations.get(name)!;
    for (const other of declarations.keys()) if (!included.has(other) && used(text, other)) pending.push(other);
  }
  return [...included].map(name => declarations.get(name)!).join("\n");
}

type ImportBinding = { spec: string; names: string[]; named: string[] };

function importsOf(source: string): ImportBinding[] {
  const result: ImportBinding[] = [];
  for (const m of source.matchAll(/^\s*import\s+(?!type\b)([^;]*?)\s+from\s+"([^"]+)"/gm)) {
    const clause = m[1];
    const names: string[] = [];
    const named: string[] = [];
    const defaultMatch = clause.match(/^([A-Za-z_$][\w$]*)/);
    if (defaultMatch) names.push(defaultMatch[1]);
    const ns = clause.match(/\*\s+as\s+([\w$]+)/);
    if (ns) names.push(ns[1]);
    const braces = clause.match(/\{([^}]*)\}/);
    if (braces) {
      for (const part of braces[1].split(",")) {
        const item = part.trim().replace(/^type\s+/, "");
        if (!item || part.trim().startsWith("type ")) continue;
        const [original, alias] = item.split(/\s+as\s+/);
        names.push((alias ?? original).trim());
        named.push(original.trim());
      }
    }
    result.push({ spec: m[2], names, named });
  }
  return result;
}

const used = (text: string, name: string) => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}(?![\\w$])`).test(text);

/**
 * Procedimentos `trpc.a.b.c` alcançáveis a partir da página: o arquivo de entrada (só o trecho da
 * função exportada, quando o arquivo agrupa várias páginas) e, recursivamente, os arquivos do próprio
 * web importados **e usados** nesse trecho. Em arquivos importados por nome, só contam os trechos das
 * funções importadas. Ficam de fora `components/ui` e testes.
 */
export function trpcUsageFrom(entry: string, exportName: string | null = null): TrpcUsage[] {
  const seen = new Set<string>();
  const usages: TrpcUsage[] = [];
  const queue: Array<{ file: string; names: string[] | null }> = [{ file: entry, names: exportName ? [exportName] : null }];
  while (queue.length) {
    const { file, names } = queue.shift()!;
    const key = `${file}#${names?.slice().sort().join(",") ?? "*"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const source = read(file);
    const scanned = (names && reachableSegment(source, names)) ?? source;
    for (const m of scanned.matchAll(TRPC_CALL)) usages.push({ procedure: m[1], file: path.relative(WEB_SRC, file) });
    const body = scanned.replace(/^\s*import\s[^;]*;/gm, "");
    for (const binding of importsOf(source)) {
      if (!binding.names.some(name => used(body, name))) continue;
      const target = resolveImport(file, binding.spec);
      if (!target || target.includes(`${path.sep}components${path.sep}ui${path.sep}`) || /\.test\.tsx?$/.test(target)) continue;
      const usedNamed = binding.named.filter((original, i) => {
        const local = binding.names[binding.names.length - binding.named.length + i];
        return used(body, local);
      });
      const onlyNamed = usedNamed.length > 0 && binding.names.length === binding.named.length;
      queue.push({ file: target, names: onlyNamed ? usedNamed : null });
    }
  }
  return usages;
}

export function pageEntryFile(page: { file: string }): string {
  return resolveImport(path.join(WEB_SRC, "App.tsx"), `./${page.file}`) ?? path.join(WEB_SRC, page.file);
}

/** Nome do roteador → chave no `appRouter` (`finance: financeRouter`). */
export function appRouterKeys(routersSource: string): Map<string, string> {
  const block = routersSource.slice(routersSource.indexOf("export const appRouter = router({"));
  const keys = new Map<string, string>();
  for (const m of block.matchAll(/^\s*(\w+):\s*(\w+),/gm)) keys.set(m[2], m[1]);
  return keys;
}

/**
 * `financeRouter.charges.pay.raw` → `finance.charges.pay.raw`. O analisador termina o nome com
 * a variável local da chamada (`raw`, `payload`, `result`...), então o procedimento do web é
 * comparado por prefixo (`procedureMatches`).
 */
export function bffOwner(fn: string, keys: Map<string, string>): string | null {
  const [routerVar, ...rest] = fn.split(".");
  const key = keys.get(routerVar);
  if (!key || rest.length === 0) return null;
  return [key, ...rest].join(".");
}

export function procedureMatches(procedure: string, owner: string): boolean {
  return owner === procedure || owner.startsWith(`${procedure}.`);
}
