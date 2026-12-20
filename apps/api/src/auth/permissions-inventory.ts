import 'reflect-metadata'
import { RequestMethod } from '@nestjs/common'
import { GUARDS_METADATA, INTERCEPTORS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { ROLES_KEY } from './decorators/roles.decorator'
import { IS_PUBLIC_KEY } from './decorators/public.decorator'

/**
 * §35 (§36: todos os arquivos com controladores, não só `*.controller.ts`) — inventário de permissões de todas as rotas HTTP da API, lido dos metadados reais dos controladores (as mesmas
 * informações que o Nest usa): método, caminho, papéis exigidos e guardas. Usado pelo teste de regressão de permissões
 * e para gerar a evidência de homologação. Não altera nenhuma rota.
 */
export type RouteEntry = { route: string; controller: string; roles: string[]; guards: string[] }

// §36: every source file that declares a controller (many live outside `*.controller.ts`, e.g. `finance/financial-reports.ts`,
// `commerce/pos.ts`); specs, declarations and the bootstrap are never loaded.
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__snapshots__' ? [] : files(path)
    if (!/\.ts$/.test(name) || /\.(spec|test|d)\.ts$/.test(name) || name === 'main.ts') return []
    return /@Controller\(/.test(readFileSync(path, 'utf8')) ? [path] : []
  })

const guardNames = (target: object): string[] =>
  ((Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as Array<{ name?: string }>)
    // Passport's AuthGuard('strategy') is a mixin with a random hexadecimal name per process.
    .map((g) => { const name = g?.name ?? String(g); return /^[0-9a-f]{12,}$/.test(name) ? 'PassportAuthGuard' : name })

const interceptorNames = (target: object): string[] =>
  ((Reflect.getMetadata(INTERCEPTORS_METADATA, target) ?? []) as Array<{ name?: string }>).map((i) => i?.name ?? String(i))

/**
 * Rotas de um controlador a partir dos metadados do Nest (método, caminho, papéis, guardas).
 * Compartilhado pelo inventário (§35) e pelo registro de áreas comerciais em tempo de execução (MOD-03a).
 */
export type RouteMetadata = RouteEntry & {
  path: string
  /** `@Public()` no método ou na classe: sem sessão de usuário (callbacks de provedores, links de clientes). */
  isPublic: boolean
  /** Exige sessão de usuário: `JwtAuthGuard` presente e rota não pública (o guard não é global). */
  authenticated: boolean
  /** Interceptores da classe e do método (ex.: `PlatformCrossTenantReadInterceptor`). */
  interceptors: string[]
}

export function controllerRoutes(ctrl: { name: string; prototype: Record<string, unknown> }): RouteMetadata[] {
  return controllerHandlerRoutes(ctrl).map(({ meta }) => meta)
}

/**
 * Rotas de um único método do controlador (MOD-03b: a guarda comercial lê o caminho-modelo e a exigência de
 * sessão da mesma fonte que o inventário, sem depender do caminho real da requisição).
 */
export function handlerRoutes(ctrl: { name: string; prototype: Record<string, unknown> }, handlerName: string): RouteMetadata[] {
  return controllerHandlerRoutes(ctrl).filter(({ handler }) => handler === handlerName).map(({ meta }) => meta)
}

function controllerHandlerRoutes(ctrl: { name: string; prototype: Record<string, unknown> }): Array<{ handler: string; meta: RouteMetadata }> {
  const out: Array<{ handler: string; meta: RouteMetadata }> = []
  const classPublic = Reflect.getMetadata(IS_PUBLIC_KEY, ctrl) === true
  const base = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '')
  const classRoles: string[] = Reflect.getMetadata(ROLES_KEY, ctrl) ?? []
  const classGuards = guardNames(ctrl)
  const classInterceptors = interceptorNames(ctrl)
  for (const key of Object.getOwnPropertyNames(ctrl.prototype)) {
    const handler = ctrl.prototype[key]
    if (key === 'constructor' || typeof handler !== 'function') continue
    const method = Reflect.getMetadata(METHOD_METADATA, handler)
    if (method === undefined) continue
    const paths = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, handler) ?? '')
    const roles: string[] = Reflect.getMetadata(ROLES_KEY, handler) ?? classRoles
    const guards = [...new Set([...classGuards, ...guardNames(handler as object)])]
    const isPublic = classPublic || Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true
    const authenticated = !isPublic && guards.includes('JwtAuthGuard')
    const interceptors = [...new Set([...classInterceptors, ...interceptorNames(handler as object)])].sort()
    for (const b of base) for (const p of paths) {
      const path = `/${[b, p].map((x) => String(x).replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')}`
      out.push({ handler: key, meta: { route: `${RequestMethod[method]} ${path}`, path, controller: ctrl.name, roles: [...roles].sort(), guards: guards.sort(), isPublic, authenticated, interceptors } })
    }
  }
  return out
}

/** Metadados completos de todas as rotas (inclui `isPublic`/`authenticated`). */
export function routeMetadataInventory(srcDir: string): RouteMetadata[] {
  const out: RouteMetadata[] = []
  for (const file of files(srcDir).sort()) {
    const mod = require(file)
    for (const exported of Object.values(mod)) {
      if (typeof exported !== 'function' || Reflect.getMetadata(PATH_METADATA, exported) === undefined) continue
      const ctrl = exported as { name: string; prototype: Record<string, unknown> }
      if (!Reflect.hasMetadata('__controller__', ctrl) && !Reflect.hasMetadata(PATH_METADATA, ctrl)) continue
      out.push(...controllerRoutes(ctrl))
    }
  }
  return out
}

export function permissionsInventory(srcDir: string): RouteEntry[] {
  const out: RouteEntry[] = []
  for (const file of files(srcDir).sort()) {
    const mod = require(file)
    for (const exported of Object.values(mod)) {
      if (typeof exported !== 'function' || Reflect.getMetadata(PATH_METADATA, exported) === undefined) continue
      const ctrl = exported as { name: string; prototype: Record<string, unknown> }
      if (!Reflect.hasMetadata('__controller__', ctrl) && !Reflect.hasMetadata(PATH_METADATA, ctrl)) continue
      for (const { route, controller, roles, guards } of controllerRoutes(ctrl)) out.push({ route, controller, roles, guards })
    }
  }
  return out.sort((a, b) => a.route.localeCompare(b.route) || a.controller.localeCompare(b.controller))
}
