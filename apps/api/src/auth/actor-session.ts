/**
 * Quem pede e com qual sessão, como o token validado pelo JwtStrategy informa. Nunca é montado a partir do corpo da
 * requisição. Serve para conferir de novo, na hora de gravar, se esta sessão ainda vale.
 */
export type ActorSession = {
  userId: string
  orgId: string
  personId: string | null
  sessionVersion: number
  /** Tokens antigos não têm sessão por aparelho: valem pela versão e pelo prazo. */
  sid: string | null
  /** Fim da validade do token, em segundos. */
  exp: number | null
}

export function actorSession(user: any): ActorSession {
  return {
    userId: user?.userId ?? user?.sub ?? '',
    orgId: user?.orgId ?? '',
    personId: user?.personId ?? null,
    // Sem versão não há sessão que confira: -1 nunca existe no banco.
    sessionVersion: Number.isInteger(user?.sessionVersion) ? user.sessionVersion : -1,
    sid: typeof user?.sid === 'string' && user.sid ? user.sid : null,
    exp: Number.isFinite(user?.exp) ? user.exp : null,
  }
}
