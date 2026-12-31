import { IsInt, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator'

const INT_MAX = 2147483647

export class ReconcileChargeDto {
  /** O valor correto que a tela mostrou. Se mudou, nada é gravado. */
  @IsInt() @Min(0) @Max(INT_MAX) expectedChargeCents!: number
}

export class ManualRefundDto {
  @IsString() @MinLength(8) @MaxLength(100) entryKey!: string
  @IsInt() @Min(1) @Max(INT_MAX) amountCents!: number
  /** Dia em que o dinheiro foi devolvido, no fuso da empresa. */
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/) refundedOn!: string
  @IsString() @MinLength(3) @MaxLength(500) reason!: string
}

export class UndoRefundDto {
  @IsString() @MinLength(3) @MaxLength(500) reason!: string
}
