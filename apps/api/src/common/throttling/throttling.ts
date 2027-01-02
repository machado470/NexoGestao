import { createHash } from 'crypto'
import { ExecutionContext, Inject, Injectable, Optional, ServiceUnavailableException, SetMetadata, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { ThrottlerGuard, ThrottlerOptions } from '@nestjs/throttler'
import type { ThrottlerRequest } from '@nestjs/throttler/dist/throttler.guard.interface'
import { ExtractJwt } from 'passport-jwt'
import { resolveJwtSecret } from '../../auth/jwt-secret'
import { validateRequestSession } from '../../auth/request-session'
import { PrismaService } from '../../prisma/prisma.service'
import { ReadAdmission } from './read-admission'
import { SENSITIVE_KEY_PREFIX, THROTTLE_UNAVAILABLE_RETRY_AFTER_SECONDS, ThrottlerStorageUnavailableException } from './redis-throttler.storage'

/**
 * Rate limiting policy.
 *
 * Every browser request reaches this API through the web BFF, so `req.ip` is the BFF's address
 * for all users (and Railway's edge for public callers). Per-IP limits were therefore shared by
 * the whole platform. Limits are now counted per authenticated user; anonymous credential
 * routes are counted per account/token, under a coarse per-IP ceiling. `trust proxy` is NOT
 * enabled, so a client-supplied X-Forwarded-For can never select or reset a bucket.
 */
export const DEFAULT_THROTTLER = 'default'
export const ANONYMOUS_THROTTLER = 'anonymous'
export const MINUTE_MS = 60_000

export const THROTTLERS: ThrottlerOptions[] = [
  // Per user (verified JWT) or, without a valid session, per peer IP.
  { name: DEFAULT_THROTTLER, ttl: MINUTE_MS, limit: 10 },
  // Ceiling for requests without a valid session, per peer IP. Authenticated requests skip it.
  { name: ANONYMOUS_THROTTLER, ttl: MINUTE_MS, limit: 300 },
]

/** Credential endpoints: ceiling on anonymous attempts per peer IP (platform-wide behind the BFF). */
export const AUTH_ANONYMOUS_LIMIT = 100

/** Skips every configured throttler (SkipThrottle() alone only skips "default"). */
export const SKIP_ALL_THROTTLERS = { [DEFAULT_THROTTLER]: true, [ANONYMOUS_THROTTLER]: true }

/**
 * Marks credential and payment routes. With shared (Redis) counters, these routes follow
 * THROTTLE_REDIS_SENSITIVE_FAILURE when Redis is unavailable instead of per-process counters.
 */
export const SENSITIVE_THROTTLE = 'nexo:throttle:sensitive'
export const SensitiveThrottle = () => SetMetadata(SENSITIVE_THROTTLE, true)

/**
 * Reads that every page makes (company preferences, own commercial entitlements, notification list and stream).
 * The default of 10/min refused people with a few tabs open. The higher limit belongs to a session already validated
 * against the database, in that person's bucket; refused credentials and requests without a session keep the old limit.
 */
export const SESSION_READ_LIMIT = 120
/** The notification list runs several queries per call, far more than the other page reads. */
export const NOTIFICATION_LIST_LIMIT = 60
export const SESSION_READ_THROTTLE = 'nexo:throttle:session-read'
export const SessionReadThrottle = (limit: number = SESSION_READ_LIMIT) => SetMetadata(SESSION_READ_THROTTLE, limit)
/**
 * Page reads running at once in this process, before any database work. The notification list has its own, smaller share,
 * so it can never hold every slot. Above it: a short wait and then an explicit 503 with Retry-After.
 */
export const PAGE_READ_ADMISSION = { active: 6, waiting: 200, waitMs: 1_500 }
export const NOTIFICATION_LIST_ADMISSION = { active: 2, waiting: 60, waitMs: 1_500 }
export const PAGE_READ_BUSY_RETRY_AFTER_SECONDS = 5
const RELEASE = Symbol('nexoPageReadRelease')
/** A long response (the stream) gives its slot back once it has started; the others do it when they end. */
export const releasePageRead = (req: Record<string | symbol, any>) => (req[RELEASE] as (() => void) | undefined)?.()

/** Recently refused credentials skip the database query. Only an optimization: the shared counters decide. */
const REFUSED_CREDENTIALS_MAX = 10_000

const IDENTITY = Symbol('nexoThrottleIdentity')

const bearerToken = ExtractJwt.fromAuthHeaderAsBearerToken()
const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

function rawSessionToken(req: Record<string, any>): string | null {
  const header = req?.headers?.authorization
  if (typeof header === 'string' && /^bearer\s+/i.test(header)) {
    const token = header.replace(/^bearer\s+/i, '').trim()
    if (token) return token
  }
  const queryToken = req?.query?.token
  return typeof queryToken === 'string' && queryToken.trim() ? queryToken.trim() : null
}

export function peerTracker(req: Record<string, any>): string {
  // req.ip is the socket peer: X-Forwarded-For is ignored because trust proxy is off.
  return `ip:${String(req?.ip ?? req?.socket?.remoteAddress ?? 'unknown')}`
}

/** Per-route tracker keyed by a normalized body field (account email or one-time token), hashed. */
export function bodyFieldTracker(field: string, options: { lowercase?: boolean } = {}) {
  return (req: Record<string, any>): string => {
    const raw = req?.body?.[field]
    if (typeof raw !== 'string' || !raw.trim()) return peerTracker(req)
    const value = options.lowercase ? raw.trim().toLowerCase() : raw.trim()
    return `${field}:${digest(value)}`
  }
}

export const accountEmailTracker = bodyFieldTracker('email', { lowercase: true })
export const bodyTokenTracker = bodyFieldTracker('token')
export const bodyIdTokenTracker = bodyFieldTracker('idToken')

@Injectable()
export class NexoThrottlerGuard extends ThrottlerGuard {
  private jwt?: JwtService | null
  private readonly admissions = { page: new ReadAdmission(PAGE_READ_ADMISSION), list: new ReadAdmission(NOTIFICATION_LIST_ADMISSION) }
  private readonly refusedCredentials = new Map<string, number>()
  @Optional() @Inject(PrismaService) private readonly prisma?: PrismaService

  /** Verified session identity (signature + expiry only; JwtAuthGuard still authenticates). */
  protected sessionIdentity(req: Record<string | symbol, any>): string | null {
    if (req && IDENTITY in req) return req[IDENTITY] as string | null
    let identity: string | null = null
    const token = rawSessionToken(req)
    if (token) {
      const payload = this.verifiedPayload(token)
      if (payload) identity = `user:${typeof payload.orgId === 'string' ? payload.orgId : '-'}:${payload.sub}`
    }
    if (req) req[IDENTITY] = identity
    return identity
  }

  private verifiedPayload(token: string): { sub: string; orgId?: string } | null {
    try {
      const payload = this.verifier()?.verify<{ sub?: string; orgId?: string }>(token)
      return payload && typeof payload.sub === 'string' && payload.sub ? { ...payload, sub: payload.sub } : null
    } catch {
      return null
    }
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    return this.sessionIdentity(req) ?? peerTracker(req)
  }

  protected async handleRequest(requestProps: ThrottlerRequest): Promise<boolean> {
    const readLimit = this.reflector.get<number>(SESSION_READ_THROTTLE, requestProps.context.getHandler())
    try {
      if (readLimit && requestProps.throttler.name === DEFAULT_THROTTLER) return await this.handleSessionRead(requestProps, readLimit)
      if (requestProps.throttler.name === ANONYMOUS_THROTTLER) {
        const req = requestProps.context.switchToHttp().getRequest()
        if (this.sessionIdentity(req)) return true
        // The anonymous ceiling is always per peer IP, even where a route keys "default" by account.
        return await super.handleRequest({ ...requestProps, getTracker: (r: Record<string, any>) => peerTracker(r) })
      }
      return await super.handleRequest(requestProps)
    } catch (error) {
      if (error instanceof ThrottlerStorageUnavailableException) {
        const { res } = this.getRequestResponse(requestProps.context)
        this.setResponseHeader(res, 'Retry-After', THROTTLE_UNAVAILABLE_RETRY_AFTER_SECONDS)
      }
      throw error
    }
  }

  /**
   * Three separate counters: per credential before any query (one session never needs more than the route limit), per
   * person once the session is confirmed in the database, and per refused credential at the limit without a session.
   * A refused credential therefore never spends the allowance of that person's valid sessions, on any replica.
   */
  private async handleSessionRead(props: ThrottlerRequest, limit: number): Promise<boolean> {
    const count = (tracker: string, max = props.limit) => super.handleRequest({ ...props, limit: max, getTracker: async () => tracker })
    const req = props.context.switchToHttp().getRequest()
    const token = bearerToken(req)
    const payload = token ? this.verifiedPayload(token) : null
    if (!token || !payload) {
      req[IDENTITY] = null
      return count(peerTracker(req))
    }
    const credential = digest(token), refused = () => count(`refused:${credential}`)
    if ((this.refusedCredentials.get(credential) ?? 0) > Date.now()) return refused()
    await count(`credential:${credential}`, limit)
    if (!this.prisma) return refused()
    await this.admitRead(props.context, limit)
    let session: { sub: string; orgId: string }
    try {
      session = await validateRequestSession(this.prisma, req, token, payload)
    } catch (error) {
      // Database failure is not a refusal: the route reports it, and the attempt is already counted above.
      if (!(error instanceof UnauthorizedException)) return true
      this.refusedCredentials.delete(credential)
      this.refusedCredentials.set(credential, Date.now() + MINUTE_MS)
      if (this.refusedCredentials.size > REFUSED_CREDENTIALS_MAX) this.refusedCredentials.delete(this.refusedCredentials.keys().next().value!)
      return refused()
    }
    return count(`user:${session.orgId}:${session.sub}`, limit)
  }

  private async admitRead(context: ExecutionContext, limit: number): Promise<void> {
    const { req, res } = this.getRequestResponse(context) as { req: Record<string | symbol, any>; res: any }
    const gone = new AbortController()
    res.once('close', () => gone.abort())
    const release = await (limit === NOTIFICATION_LIST_LIMIT ? this.admissions.list : this.admissions.page).enter(gone.signal)
    if (!release) {
      this.setResponseHeader(res, 'Retry-After', PAGE_READ_BUSY_RETRY_AFTER_SECONDS as any)
      throw new ServiceUnavailableException({ code: 'PAGE_READS_BUSY', message: 'Muitas consultas ao mesmo tempo. Tente novamente em alguns segundos.' })
    }
    req[RELEASE] = release
    res.once('finish', release)
    res.once('close', release)
    if (res.destroyed) release()
  }

  /** Same hashed key as the library; sensitive routes are tagged so storage applies their failure policy. */
  protected generateKey(context: ExecutionContext, suffix: string, name: string): string {
    const key = super.generateKey(context, suffix, name)
    const sensitive = this.reflector.getAllAndOverride<boolean>(SENSITIVE_THROTTLE, [context.getHandler(), context.getClass()])
    return sensitive ? `${SENSITIVE_KEY_PREFIX}${key}` : key
  }

  private verifier(): JwtService | null {
    if (this.jwt !== undefined) return this.jwt
    try {
      this.jwt = new JwtService({ secret: resolveJwtSecret({ get: (key: string) => process.env[key] } as any) })
    } catch {
      this.jwt = null
    }
    return this.jwt
  }
}

