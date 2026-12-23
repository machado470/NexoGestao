import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { map } from 'rxjs'

/**
 * F2 · Lote 13 — compatibilidade entre publicações independentes da API e da Web.
 *
 * O Lote 10 acrescentou `mergedIntoId`/`mergedAt` ao cliente. A Web publicada valida o cliente embutido nas
 * cobranças com esquema estrito e recusaria os campos novos (o ensaio de promoção mostrou 500 em
 * `finance.charges.list` com Web antiga e API nova). Os campos só têm significado quando o cadastro foi
 * unificado; enquanto são nulos, saem da resposta. A Web nova trata ausência e nulo do mesmo jeito.
 * Mesmo princípio do `ServiceOrderPublicShapeInterceptor`.
 */
export function stripUnmergedCustomerFields(value: unknown, depth = 0): unknown {
  if (depth > 10 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    for (const item of value) stripUnmergedCustomerFields(item, depth + 1)
    return value
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  const record = value as Record<string, unknown>
  if ('mergedIntoId' in record && 'mergedAt' in record && record.mergedIntoId == null && record.mergedAt == null) {
    delete record.mergedIntoId
    delete record.mergedAt
  }
  for (const key of Object.keys(record)) stripUnmergedCustomerFields(record[key], depth + 1)
  return value
}

@Injectable()
export class CustomerMergeShapeInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map((value) => stripUnmergedCustomerFields(value)))
  }
}
