import type { Type } from '@nestjs/common'
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants'
import type { ExternalContextCreator, ModuleRef, ModulesContainer } from '@nestjs/core'
import { RouteParamsFactory } from '@nestjs/core/router/route-params-factory'
import { DashboardController } from '../dashboard/dashboard.controller'
import { FinanceController } from '../finance/finance.controller'
import { AppointmentsController } from '../appointments/appointments.controller'
import { RestockController } from '../commerce/restock'
import { OrganizationSettingsController } from '../organization-settings/organization-settings.controller'

/**
 * P2.6-R1 — lote de leituras da Luma (`POST /v1/luma/usage/native/batch`).
 *
 * Cada item é executado pelo MESMO pipeline da rota HTTP original (guards de classe e de método,
 * guards e interceptadores globais, pipes e filtros), via `ExternalContextCreator` do Nest:
 * JwtAuthGuard revalida a sessão persistida em cada item (revogação), RolesGuard aplica o papel,
 * TenantAccess/OrgContext isolam a organização e o interceptador comercial decide o módulo.
 * Nenhuma regra de autorização é reescrita aqui. Só rotas GET desta lista fechada podem entrar.
 */
type RouteEntry = { controller: Type<unknown>; method: string }
export const LUMA_BATCH_ROUTES: Readonly<Record<string, RouteEntry>> = {
  '/dashboard/metrics': { controller: DashboardController, method: 'getMetrics' },
  '/finance/open-balances': { controller: FinanceController, method: 'openBalances' },
  '/appointments': { controller: AppointmentsController, method: 'list' },
  '/commerce/restock': { controller: RestockController, method: 'suggestions' },
  '/organization-settings/display-preferences': { controller: OrganizationSettingsController, method: 'getDisplayPreferences' },
}
export const LUMA_BATCH_MAX_ITEMS = 8

export type LumaBatchItemResult = { status: number; body: unknown; retryAfter?: string }

/** Query como o Express entrega: chave repetida vira lista (as guardas de organização conferem todas). */
export function parseBatchPath(path: string): { pathname: string; query: Record<string, string | string[]> } | null {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.length > 512) return null
  const url = new URL(path, 'http://luma.internal')
  if (url.origin !== 'http://luma.internal' || !Object.prototype.hasOwnProperty.call(LUMA_BATCH_ROUTES, url.pathname)) return null
  const query: Record<string, string | string[]> = {}
  for (const [key, value] of url.searchParams) {
    const current = query[key]
    query[key] = current === undefined ? value : Array.isArray(current) ? [...current, value] : [current, value]
  }
  return { pathname: url.pathname, query }
}

/** Resposta capturada: o filtro global de exceções escreve aqui o mesmo corpo de erro do HTTP. */
class CapturedResponse {
  statusCode = 200
  body: unknown = undefined
  written = false
  headersSent = false
  private readonly headers = new Map<string, string>()
  status(code: number) { this.statusCode = code; return this }
  json(body: unknown) { this.body = body; this.written = true; return this }
  send(body: unknown) { this.body = body; this.written = true; return this }
  end() { this.written = true; return this }
  setHeader(name: string, value: unknown) { this.headers.set(name.toLowerCase(), String(value)); return this }
  header(name: string, value: unknown) { return this.setHeader(name, value) }
  set(name: string, value: unknown) { return this.setHeader(name, value) }
  getHeader(name: string) { return this.headers.get(name.toLowerCase()) }
  removeHeader(name: string) { this.headers.delete(name.toLowerCase()) }
  type() { return this }
}

export class LumaBatchExecutor {
  private readonly handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()
  private readonly paramsFactory = new RouteParamsFactory()

  constructor(private readonly moduleRef: ModuleRef, private readonly contexts: ExternalContextCreator, private readonly modules: ModulesContainer) {}

  /**
   * O `ExternalContextCreator` procura o módulo entre os providers; controllers não estão lá e, sem o
   * módulo, os guards declarados com @UseGuards seriam descartados. Aqui o módulo é o que declara o
   * controller; sem ele, o item falha fechado (nunca executa sem as guardas da rota).
   */
  private moduleKeyOf(controller: Type<unknown>): string {
    for (const [key, module] of this.modules.entries()) if (module.controllers.has(controller)) return key
    throw new Error(`Controller fora do contêiner: ${controller.name}`)
  }

  private handlerFor(pathname: string) {
    const cached = this.handlers.get(pathname)
    if (cached) return cached
    const entry = LUMA_BATCH_ROUTES[pathname]
    const instance = this.moduleRef.get(entry.controller, { strict: false }) as Record<string, (...args: unknown[]) => unknown>
    const factory = { exchangeKeyForValue: (type: number, data: unknown, args: unknown[]) =>
      this.paramsFactory.exchangeKeyForValue(type, data as never, { req: args[0] as never, res: args[1] as never, next: args[2] as never }) }
    const moduleKey = this.moduleKeyOf(entry.controller)
    const creator = Object.create(this.contexts) as ExternalContextCreator & Record<string, unknown>
    creator.getContextModuleKey = () => moduleKey
    creator.findContextModuleName = () => moduleKey
    const handler = creator.create(instance, instance[entry.method], entry.method, ROUTE_ARGS_METADATA, factory as never,
      undefined, undefined, { guards: true, interceptors: true, filters: true }, 'http') as (...args: unknown[]) => Promise<unknown>
    this.handlers.set(pathname, handler)
    return handler
  }

  /** Executa um item com uma requisição derivada da original (mesmos cabeçalhos e endereço). */
  async run(req: Record<string, unknown>, path: string): Promise<LumaBatchItemResult> {
    const parsed = parseBatchPath(path)
    if (!parsed) return { status: 400, body: { ok: false, error: { code: 'LUMA_BATCH_ROUTE', message: 'Rota fora do lote da Luma.' } } }
    const url = `/v1${path}`
    // Propriedades próprias (Express 5 expõe `query` como getter no protótipo; atribuir falharia).
    const sub = Object.create(req) as Record<string, unknown>
    const own = { method: 'GET', url, originalUrl: url, query: parsed.query, params: {}, body: undefined,
      user: undefined, route: { path: `/v1${parsed.pathname}` } }
    for (const [key, value] of Object.entries(own)) Object.defineProperty(sub, key, { value, writable: true, enumerable: true, configurable: true })
    const res = new CapturedResponse()
    try {
      const value = await this.handlerFor(parsed.pathname)(sub, res, () => undefined)
      if (res.written) return this.result(res)
      return { status: 200, body: value }
    } catch (error) {
      // Sem filtro que trate (não deveria ocorrer: o filtro global trata tudo), falha como 500.
      if (res.written) return this.result(res)
      const status = typeof (error as { getStatus?: () => number })?.getStatus === 'function' ? (error as { getStatus: () => number }).getStatus() : 500
      return { status, body: { ok: false, error: { code: 'LUMA_BATCH_ITEM', message: 'Falha na leitura.' } } }
    }
  }

  private result(res: CapturedResponse): LumaBatchItemResult {
    const retryAfter = res.getHeader('retry-after')
    return { status: res.statusCode, body: res.body, ...(retryAfter ? { retryAfter } : {}) }
  }
}
