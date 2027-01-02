import type { PrismaService } from '../prisma/prisma.service'
import { validatePersistedSession } from './persisted-session'

type Session = Awaited<ReturnType<typeof validatePersistedSession>>
const VALIDATED = Symbol('nexoValidatedSession')

/**
 * Validação persistida da sessão, uma vez por requisição: a proteção de limite das leituras de página pergunta antes da
 * autenticação da rota, e as duas usam o mesmo resultado. Só vale para o mesmo token do cabeçalho.
 */
export function validateRequestSession(prisma: PrismaService, req: Record<string | symbol, any>, token: string, payload: unknown): Promise<Session> {
  const known = req[VALIDATED] as { token: string; session: Promise<Session> } | undefined
  if (known?.token === token) return known.session
  const session = validatePersistedSession(prisma, payload)
  req[VALIDATED] = { token, session }
  return session
}
