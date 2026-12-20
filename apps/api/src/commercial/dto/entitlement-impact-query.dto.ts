import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'
import { IMPACT_MAX_PAGE } from '../../common/commercial/commercial-entitlements.service'

/** MOD-03a: paginação do relatório de impacto (cursor = id da última organização da página anterior). */
export class EntitlementImpactQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(IMPACT_MAX_PAGE)
  limit?: number

  @IsOptional()
  @IsString()
  @MaxLength(64)
  cursor?: string
}
