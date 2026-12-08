import { IsISO8601, IsString, Matches, MaxLength, MinLength } from 'class-validator'

/** Decisão sobre uma versão do catálogo: o operador confirma o conteúdo revisado (hash) e registra o motivo. */
export class RetireCommercialCatalogDto {
  @IsString()
  @Matches(/^[0-9a-f]{64}$/, { message: 'contentHash deve ser o SHA-256 (64 caracteres hexadecimais) da versão revisada' })
  contentHash!: string

  @IsString()
  @MinLength(10, { message: 'Explique o motivo em pelo menos 10 caracteres' })
  @MaxLength(500)
  reason!: string
}

export class PublishCommercialCatalogDto extends RetireCommercialCatalogDto {
  @IsISO8601({ strict: true }, { message: 'effectiveFrom deve ser uma data ISO 8601' })
  effectiveFrom!: string
}
