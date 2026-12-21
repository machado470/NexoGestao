import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator'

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

  /**
   * P2.5-A — leituras de controle devolvidas na mesma requisição, só depois da reserva concedida e já
   * contadas em `count` pelo BFF: direitos comerciais (resumidos) e fuso horário da organização.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @IsIn(['entitlements', 'timeZone'], { each: true })
  include?: Array<'entitlements' | 'timeZone'>
}

/** L1-C — fim da pergunta do motor nativo. L1-D1: pode guardar o contexto da conversa. */
export class LumaNativeFinishDto {
  @IsString()
  @MaxLength(100)
  @Matches(/^\d{4}-\d{2}-\d{2}\.[0-9a-f-]{36}$/)
  questionId!: string

  /** Id aleatório da conversa na tela (UUID). Sem ele, nada é guardado. */
  @IsOptional()
  @IsString()
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  conversationId?: string

  /** Contexto opaco do BFF: só ASCII imprimível, até 2 KB (estrutura, sem texto nem valores). */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  @Matches(/^[\x20-\x7e]{1,2048}$/)
  context?: string
}

/** L1-D1 — início da pergunta, com a conversa cujo contexto o BFF quer ler. */
export class LumaNativeBeginDto {
  @IsOptional()
  @IsIn(['queued'])
  ingress?: 'queued'

  @IsOptional()
  @IsString()
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  conversationId?: string
}

/** L1-D1 — "Limpar conversa". */
export class LumaContextClearDto {
  @IsString()
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  conversationId!: string
}

// ───────────────────────── §15.9 cota de teste e Laboratório ─────────────────────────

/** Reset administrativo da cota de um testador (padrão: o próprio usuário). */
export class LumaQuotaResetDto {
  @IsOptional()
  @IsString()
  @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  userId?: string
}

const SHORT_ID = /^[a-z0-9_]{1,40}$/

/** Registro de uma pergunta de teste (enviado pelo BFF; só vale para testador no modo de teste). */
export class LumaLabRecordDto {
  @IsString() @MaxLength(500) question!: string
  @IsString() @Matches(/^(ADMIN|MANAGER|STAFF|VIEWER)$/) role!: string
  @IsString() @Matches(SHORT_ID) status!: string
  @IsString() @MaxLength(2000) text!: string
  @IsOptional() @IsString() @Matches(SHORT_ID) plan!: string | null
  @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @Matches(SHORT_ID, { each: true }) capabilities!: string[]
  @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @Matches(SHORT_ID, { each: true }) periods!: string[]
  @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @Matches(SHORT_ID, { each: true }) sources!: string[]
  @IsOptional() @IsString() @Matches(SHORT_ID) context!: string | null
  @IsOptional() @IsString() @Matches(SHORT_ID) verification!: string | null
  @IsInt() @Min(0) @Max(100) readsReserved!: number
  @IsInt() @Min(0) @Max(100) readsUsed!: number
  @IsInt() @Min(0) @Max(120_000) latencyMs!: number
  @IsNumber() @Min(0) @Max(120_000) interpretMs!: number
  @IsString() @MaxLength(40) brain!: string
  @IsString() @MaxLength(20) lexicon!: string
  @IsOptional() @IsString() @Matches(SHORT_ID) admission?: string | null
}

export class LumaLabFeedbackDto {
  @IsString() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) id!: string
  @IsIn(['correct', 'incorrect', 'incomplete', 'ambiguous']) verdict!: 'correct' | 'incorrect' | 'incomplete' | 'ambiguous'
  @IsOptional()
  @IsIn(['interpretacao', 'periodo', 'indicador', 'permissao', 'fonte', 'resposta', 'esclarecimento', 'fora_escopo', 'desempenho', 'outro'])
  errorClass?: 'interpretacao' | 'periodo' | 'indicador' | 'permissao' | 'fonte' | 'resposta' | 'esclarecimento' | 'fora_escopo' | 'desempenho' | 'outro'
  @IsOptional() @IsString() @MaxLength(280) note?: string
}

export class LumaLabListDto {
  @IsOptional() @IsInt() @Min(1) @Max(500) limit?: number
}

export class LumaLabCaseDto {
  @IsString() @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) id!: string
}

/** P2.6-R1 — lote de leituras GET da Luma (lista fechada de rotas, conferida no executor). */
export class LumaNativeBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(512, { each: true })
  paths!: string[]
}
