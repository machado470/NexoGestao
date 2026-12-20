import { Transform } from 'class-transformer'
import { IsISO8601, IsString, Matches, MaxLength, MinLength } from 'class-validator'

import {
  COMMERCIAL_DECISION_REASON_MAX_LENGTH,
  COMMERCIAL_DECISION_REASON_MIN_LENGTH,
  normalizeDecisionReason,
} from '../../common/commercial/commercial-catalog.service'

/** Decisão sobre uma versão do catálogo: o operador confirma o conteúdo revisado (hash) e registra o motivo. */
export class RetireCommercialCatalogDto {
  @IsString()
  @Matches(/^[0-9a-f]{64}$/, { message: 'contentHash deve ser o SHA-256 (64 caracteres hexadecimais) da versão revisada' })
  contentHash!: string

  // Normaliza antes de validar: o tamanho é medido no mesmo valor que será auditado.
  @Transform(({ value }) => normalizeDecisionReason(value))
  @IsString()
  @MinLength(COMMERCIAL_DECISION_REASON_MIN_LENGTH, { message: 'Explique o motivo em pelo menos 10 caracteres, sem contar espaços nas pontas' })
  @MaxLength(COMMERCIAL_DECISION_REASON_MAX_LENGTH)
  reason!: string
}

export class PublishCommercialCatalogDto extends RetireCommercialCatalogDto {
  @IsISO8601({ strict: true }, { message: 'effectiveFrom deve ser uma data ISO 8601' })
  effectiveFrom!: string
}
