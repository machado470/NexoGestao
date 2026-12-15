import { IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator'

/** Reserva do teto de tokens de uma chamada. O limite superior fino vem de LUMA_MAX_TOKENS_PER_CALL. */
export class LumaReserveTokensDto {
  /** Bilhete devolvido por POST /luma/usage/question (`AAAA-MM-DD.<uuid>`). */
  @IsString()
  @MaxLength(100)
  @Matches(/^\d{4}-\d{2}-\d{2}\.[0-9a-f-]{36}$/)
  questionId!: string

  @IsInt()
  @Min(1)
  @Max(32_000)
  estimate!: number
}

/** Acerto de uma reserva. O id é o devolvido pela reserva (`AAAA-MM.<uuid>`), da mesma pergunta. */
export class LumaSettleTokensDto {
  @IsString()
  @MaxLength(100)
  @Matches(/^\d{4}-\d{2}-\d{2}\.[0-9a-f-]{36}$/)
  questionId!: string

  @IsString()
  @MaxLength(100)
  @Matches(/^\d{4}-\d{2}\.[0-9a-f-]{36}$/)
  reservationId!: string

  @IsInt()
  @Min(0)
  @Max(1_000_000)
  actualTokens!: number
}

/** L1-C — reserva de leituras do motor nativo. O teto fino vem de LUMA_MAX_READS_PER_QUESTION. */
export class LumaNativeReadsDto {
  /** Bilhete devolvido por POST /luma/usage/native/begin (`AAAA-MM-DD.<uuid>`). */
  @IsString()
  @MaxLength(100)
  @Matches(/^\d{4}-\d{2}-\d{2}\.[0-9a-f-]{36}$/)
  questionId!: string

  @IsInt()
  @Min(1)
  @Max(20)
  count!: number
}

/** L1-C — fim da pergunta do motor nativo. */
export class LumaNativeFinishDto {
  @IsString()
  @MaxLength(100)
  @Matches(/^\d{4}-\d{2}-\d{2}\.[0-9a-f-]{36}$/)
  questionId!: string
}
