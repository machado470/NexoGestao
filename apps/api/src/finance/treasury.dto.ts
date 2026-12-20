import { IsArray, IsInt, IsString, Matches, Max, MaxLength, Min, MinLength, ArrayMinSize, ArrayMaxSize, IsUUID } from 'class-validator'

export class TreasuryAccountDto {
  @IsString() @MinLength(1) @MaxLength(120) entryKey!: string
  @IsString() @MinLength(1) @MaxLength(200) name!: string
  @Matches(/^[A-Z]{3}$/) currency!: string
  @IsInt() @Min(0) @Max(2147483647) openingBalanceCents!: number
}

export class TreasuryPayablesDto {
  @IsString() @MinLength(1) @MaxLength(120) entryKey!: string
  @IsString() @MinLength(1) @MaxLength(200) title!: string
  @Matches(/^[A-Z]{3}$/) currency!: string
  @IsInt() @Min(1) @Max(2147483647) totalCents!: number
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @Matches(/^\d{4}-\d{2}-\d{2}$/, {each:true}) dueDates!: string[]
}

class TreasuryDebitDto {
  @IsString() @MinLength(1) @MaxLength(120) entryKey!: string
  @IsUUID() fromAccountId!: string
  @Matches(/^[A-Z]{3}$/) currency!: string
  @IsInt() @Min(1) @Max(2147483647) amountCents!: number
  @IsString() @MinLength(1) @MaxLength(200) reference!: string
}

export class TreasuryTransferDto extends TreasuryDebitDto {
  @IsUUID() toAccountId!: string
}

export class TreasuryPaymentDto extends TreasuryDebitDto {
  @IsUUID() payableId!: string
}

export class TreasuryReversalDto {
  @IsString() @MinLength(1) @MaxLength(120) entryKey!: string
  @IsUUID() movementId!: string
  @IsString() @MinLength(10) @MaxLength(200) reason!: string
  @IsString() @MinLength(1) @MaxLength(200) reference!: string
}
