import { Equals, IsISO8601, IsUUID } from 'class-validator'

/** F2 · Lote 10 (complemento): unificação confirmada a partir da prévia. */
export class MergeCustomerDto {
  @IsUUID()
  sourceId!: string

  @IsISO8601()
  expectedTargetUpdatedAt!: string

  @IsISO8601()
  expectedSourceUpdatedAt!: string

  @Equals(true)
  confirm!: true
}
