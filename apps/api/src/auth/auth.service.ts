import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcrypt'
import { ClsService } from 'nestjs-cls'
import { describeDevice } from './session-device'
import { createHash, randomUUID } from 'crypto'
import { Resend } from 'resend'
import { v4 as uuidv4 } from 'uuid'

import { AnalyticsService, UsageMetricEvent } from '../analytics/analytics.service'
import { PrismaService } from '../prisma/prisma.service'
import { BCRYPT_ROUNDS, compareSecretOrDummy, dummyBcryptHash } from './password-hashing'
import { actorSession, type ActorSession } from './actor-session'
import { assertGoogleOwnsEmail } from './google-authority'
import { acceptedInvite, assertOwnSession, holdOrganization } from './identity-gate'
import { validatePersistedSession } from './persisted-session'
import { markSessionsRevoked } from './session-revocation-records'
import { lockInviteOrganizations, releaseRevokedInvite } from '../invites/revoked-invite'

/**
 * Single answer for an unknown e-mail, an account without password (pending invite, Google-only)
 * and a wrong password. Account state is only disclosed after the password was proven.
 */
export const INVALID_CREDENTIALS_MESSAGE = 'Credenciais inválidas'
export const INVALID_CREDENTIALS_CODE = 'INVALID_CREDENTIALS'

/**
 * Minimum response time of the account-specific e-mail routes (forgot-password and
 * resend-email-verification). The e-mail is still sent before answering; the floor only makes
 * "no account" answer as late as "account + delivery" whenever the provider is faster than it.
 */
export const AUTH_EMAIL_RESPONSE_FLOOR_DEFAULT_MS = 1_000
/** Kept well below the BFF upstream timeout (12 s) so a slow provider still fits. */
export const AUTH_EMAIL_RESPONSE_FLOOR_MAX_MS = 5_000

/** Accepts an integer number of milliseconds in [0, MAX]; anything else fails the boot. */
export function readAuthEmailResponseFloorMs(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return AUTH_EMAIL_RESPONSE_FLOOR_DEFAULT_MS
  const value = raw.trim()
  if (!/^\d{1,5}$/.test(value) || Number(value) > AUTH_EMAIL_RESPONSE_FLOOR_MAX_MS) {
    throw new Error(`AUTH_EMAIL_RESPONSE_FLOOR_MS must be an integer between 0 and ${AUTH_EMAIL_RESPONSE_FLOOR_MAX_MS}`)
  }
  return Number(value)
}

/** Sessão que serviu de prova ao confirmar o e-mail; é conferida de novo na gravação. */
export type SessionProof = Pick<ActorSession, 'userId' | 'sessionVersion' | 'sid' | 'exp'>

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name)
  private readonly resend: Resend | null = null
  private readonly enforceEmailVerification: boolean
  private readonly emailVerificationBypass = new Set<string>()
  private readonly emailResponseFloorMs: number

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly analytics: AnalyticsService,
    private readonly config: ConfigService,
    @Optional() private readonly cls?: ClsService,
  ) {
    const resendApiKey = this.config.get<string>('RESEND_API_KEY')

    if (resendApiKey && resendApiKey.trim().length > 0) {
      this.resend = new Resend(resendApiKey)
    } else {
      this.logger.warn(
        '[OPTIONAL][integration-missing-config] RESEND_API_KEY ausente. Recuperação por e-mail ficará desabilitada.',
      )
    }

    this.emailResponseFloorMs = readAuthEmailResponseFloorMs(
      this.config.get<string>('AUTH_EMAIL_RESPONSE_FLOOR_MS'),
    )

    this.enforceEmailVerification = this.parseBooleanEnv(
      this.config.get<string>('AUTH_ENFORCE_EMAIL_VERIFICATION'),
      false,
    )

    const bypassEmailsRaw = this.config.get<string>(
      'AUTH_EMAIL_VERIFICATION_BYPASS_EMAILS',
    )

    if (bypassEmailsRaw) {
      for (const email of bypassEmailsRaw.split(',')) {
        const normalized = email.trim().toLowerCase()
        if (normalized) {
          this.emailVerificationBypass.add(normalized)
        }
      }
    }
  }

  private parseBooleanEnv(value: string | undefined, fallback: boolean) {
    if (typeof value !== 'string') return fallback
    const normalized = value.trim().toLowerCase()
    if (!normalized) return fallback
    return ['1', 'true', 'yes', 'y', 'on'].includes(normalized)
  }

  private slugify(input: string) {
    const s = (input ?? '').trim().toLowerCase()

    const normalized = s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-+/g, '-')

    return normalized || 'org'
  }

  private async uniqueOrgSlug(base: string) {
    let slug = base
    let i = 0

    while (true) {
      const exists = await this.prisma.organization.findUnique({
        where: { slug },
        select: { id: true },
      })

      if (!exists) return slug

      i++
      slug = `${base}-${i}`
    }
  }

  private hashToken(rawToken: string) {
    return createHash('sha256').update(rawToken).digest('hex')
  }

  /**
   * F2 · Lote 12.1: cada entrada cria uma sessão por aparelho (`sid` no token), que pode ser listada e encerrada sozinha.
   * Criada por SQL direto porque a entrada acontece antes de existir contexto de organização na requisição.
   */
  async createSessionPayload(user: any) {
    // Dublês de teste sem banco não têm `$executeRaw`: emitem o token como antes (sem sessão por aparelho).
    const persistable = typeof (this.prisma as { $executeRaw?: unknown }).$executeRaw === 'function'
    const sid = persistable ? randomUUID() : undefined
    const sessionVersion = user.sessionVersion ?? 0
    const token = this.jwt.sign({
      sub: user.id,
      sessionVersion,
      role: user.role,
      orgId: user.orgId,
      personId: user.person?.id,
      ...(sid ? { sid } : {}),
    })
    if (!sid) return { token, user: { id: user.id, role: user.role, orgId: user.orgId, personId: user.person?.id } }
    const decoded = typeof this.jwt.decode === 'function' ? (this.jwt.decode(token) as { exp?: number } | null) : null
    const expiresAt = new Date(decoded?.exp ? decoded.exp * 1000 : Date.now() + 7 * 86_400_000)
    const userAgent = (this.cls?.get<string>('clientUserAgent') ?? '').slice(0, 300) || null
    // As datas guardam UTC sem fuso; o padrão da coluna usaria a hora local de um banco em outro fuso.
    await this.prisma.$executeRaw`
      INSERT INTO "UserSession" ("id", "orgId", "userId", "sessionVersion", "deviceLabel", "userAgent", "createdAt", "lastSeenAt", "expiresAt")
      VALUES (${sid}, ${user.orgId}, ${user.id}, ${sessionVersion}, ${describeDevice(userAgent)}, ${userAgent}, now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC', ${expiresAt})`

    return {
      token,
      user: {
        id: user.id,
        role: user.role,
        orgId: user.orgId,
        personId: user.person?.id,
      },
    }
  }

  async register(params: {
    orgName: string
    adminName: string
    email: string
    password: string
  }) {
    const orgName = typeof params?.orgName === 'string' ? params.orgName.trim() : ''
    const adminName = typeof params?.adminName === 'string' ? params.adminName.trim() : ''
    const email = typeof params?.email === 'string' ? params.email.trim().toLowerCase() : ''
    const password = typeof params?.password === 'string' ? params.password : ''

    if (!orgName) {
      throw new BadRequestException('Nome da empresa é obrigatório')
    }

    if (!adminName) {
      throw new BadRequestException('Nome do administrador é obrigatório')
    }

    if (!email) {
      throw new BadRequestException('Email é obrigatório')
    }

    if (password.length < 8) {
      throw new BadRequestException('A senha precisa ter ao menos 8 caracteres')
    }

    const emailInUse = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, active: true, inviteToken: true, inviteExpiresAt: true, person: { select: { id: true } } },
    })
    // Convite revogado não é conta: o e-mail volta a ficar livre para a própria pessoa criar a empresa dela.
    const revokedInvite = Boolean(emailInUse && !emailInUse.active && !emailInUse.inviteToken && emailInUse.inviteExpiresAt && !emailInUse.person)

    if (emailInUse && !revokedInvite) {
      throw new ConflictException('Email já cadastrado')
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS)
    const baseSlug = this.slugify(orgName)

    const createAccount = (slug: string) => this.prisma.$transaction(async (tx) => {
      if (revokedInvite) await releaseRevokedInvite(tx, email, await lockInviteOrganizations(tx, email))
      const org = await tx.organization.create({
        data: {
          name: orgName,
          slug,
          requiresOnboarding: true,
        },
      })

      return tx.user.create({
        data: {
          email,
          password: passwordHash,
          role: 'ADMIN',
          active: true,
          emailVerifiedAt: null,
          orgId: org.id,
          person: {
            create: {
              name: adminName,
              email,
              role: 'ADMIN',
              active: true,
              orgId: org.id,
            },
          },
        },
        include: {
          person: true,
        },
      })
    })
    const conflictOn = (error: any, field: string) => error?.code === 'P2002' && String(error?.meta?.target ?? '').includes(field)
    let createdUser: Awaited<ReturnType<typeof createAccount>> | undefined
    for (let attempt = 1; !createdUser; attempt++) {
      try {
        createdUser = await createAccount(await this.uniqueOrgSlug(baseSlug))
      } catch (error) {
        if (conflictOn(error, 'email')) throw new ConflictException('Email já cadastrado')
        // Outra empresa com o mesmo nome nasceu no mesmo instante: escolhe o próximo código, não culpa o e-mail.
        if (!conflictOn(error, 'slug') || attempt === 3) throw error
      }
    }

    let verificationEmailStatus: 'sent' | 'failed' | 'provider_unavailable' =
      'provider_unavailable'

    try {
      verificationEmailStatus = await this.sendVerificationEmail(createdUser.id, email)
    } catch (error) {
      verificationEmailStatus = 'failed'
      this.logger.warn(
        `Falha ao enviar verificação de e-mail: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }

    const canAutoLogin = !this.enforceEmailVerification
    const sessionPayload = canAutoLogin
      ? await this.createSessionPayload(createdUser)
      : undefined

    const verificationMessageByStatus = {
      sent: 'Enviamos um link de confirmação para seu e-mail. Verifique sua caixa de entrada para liberar o login.',
      failed:
        'Conta criada, mas houve falha ao enviar o e-mail de confirmação. Use o login para solicitar um novo link.',
      provider_unavailable:
        'Conta criada. Este ambiente está sem provedor de e-mail; no login você poderá solicitar novo link quando o serviço estiver ativo.',
    } as const

    return {
      success: true,
      message: canAutoLogin
        ? 'Conta criada com sucesso.'
        : verificationMessageByStatus[verificationEmailStatus],
      requiresEmailVerification: true,
      emailVerificationStatus: verificationEmailStatus,
      rollout: {
        emailVerificationEnforced: this.enforceEmailVerification,
        canAutoLogin,
      },
      ...(sessionPayload ? sessionPayload : {}),
    }
  }

  async validateGoogleUser(googleUser: any) {
    const email = (googleUser?.email ?? '').trim().toLowerCase()

    if (!email || googleUser?.emailVerified !== true) {
      throw new UnauthorizedException('Usuário Google inválido')
    }
    assertGoogleOwnsEmail({ email, emailVerified: true, hostedDomain: googleUser.hostedDomain })

    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { person: true },
    })

    if (!user) {
      throw new UnauthorizedException(
        'Nenhuma conta encontrada para este e-mail. Solicite acesso ao administrador.',
      )
    }

    if (!user.active) {
      throw new UnauthorizedException('Conta não ativada')
    }

    if (!user.person || !user.person.active) {
      throw new UnauthorizedException('Usuário sem identidade operacional ativa')
    }

    if (user.emailVerifiedAt) return await this.createSessionPayload(user)

    const claimed = await this.claimGoogleIdentity(user.id, user.orgId)
    return { ...(await this.createSessionPayload(claimed.user)), ...(claimed.credentialsReset ? { credentialsReset: true } : {}) }
  }

  /**
   * CFG-01 — primeira entrada com Google de uma conta cujo e-mail ninguém comprovou. O Google prova quem é a dona do
   * e-mail; a senha pode ter sido criada por outra pessoa. Numa só transação: anula a senha e os links pendentes,
   * encerra as sessões, marca o e-mail e audita. Quem já aceitou convite provou o e-mail e mantém a senha.
   */
  private async claimGoogleIdentity(userId: string, orgId: string) {
    return this.prisma.$transaction(async (tx) => {
      await holdOrganization(tx, orgId)
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`
      const current = await tx.user.findUnique({ where: { id: userId }, include: { person: true } })
      if (!current?.active || !current.person?.active) throw new UnauthorizedException('Conta não ativada')
      // Outra entrada simultânea já concluiu a verificação.
      if (current.emailVerifiedAt) return { user: current, credentialsReset: false }

      const proven = await acceptedInvite(tx, current.orgId, current.id)
      const credentialsReset = !proven && current.password !== null
      const user = await tx.user.update({
        where: { id: current.id },
        data: {
          emailVerifiedAt: new Date(),
          emailVerifyTokenHash: null,
          emailVerifyTokenExpiresAt: null,
          ...(proven ? {} : { password: null, resetToken: null, resetTokenExpiresAt: null, sessionVersion: { increment: 1 } }),
        },
        include: { person: true },
      })
      if (!proven) await markSessionsRevoked(tx, current.id, current.orgId, 'IDENTITY_VERIFIED')
      await tx.auditEvent.create({
        data: {
          orgId: current.orgId, action: 'IDENTITY_VERIFIED', actorUserId: current.id, actorPersonId: current.person.id,
          entityType: 'USER', entityId: current.id, context: 'E-mail comprovado pela entrada com Google',
          metadata: { method: 'GOOGLE', credentialsReset },
        },
      })
      return { user, credentialsReset }
    })
  }

  async forgotPassword(email: string) {
    const normalizedEmail = (typeof email === 'string' ? email : '').trim().toLowerCase()

    if (!normalizedEmail) {
      throw new BadRequestException('Email é obrigatório')
    }

    // Availability is global: check it before looking up an account so this
    // failure cannot distinguish registered from unregistered email addresses.
    this.ensureEmailAvailable()
    const startedAt = performance.now()
    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } })
    // Conta inativa e convite pendente recebem a mesma resposta pública, sem link: a redefinição não ativa acesso.
    if (user?.active) {
      try {
        // Sent before answering, as before C7.2b: a crash or restart never acknowledges an
        // e-mail that was not attempted.
        await this.sendPasswordReset(user.id, normalizedEmail)
      } catch {
        // A per-recipient/provider failure is observable internally, but public
        // recovery responses must not disclose whether an account exists.
        this.logger.error('[auth-email] password_reset_delivery_failed')
      }
    }
    await this.waitForEmailResponseFloor(startedAt)
    return this.emailRequestAcknowledgement()
  }

  private async sendPasswordReset(userId: string, normalizedEmail: string) {
    const rawToken = uuidv4()
    const tokenHash = this.hashToken(rawToken)
    const expiresAt = new Date()
    expiresAt.setHours(expiresAt.getHours() + 1)

    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') || 'http://localhost:3010'
    const resetLink = `${frontendUrl}/reset-password?token=${rawToken}`

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        resetToken: tokenHash,
        resetTokenExpiresAt: expiresAt,
      },
    })
    await this.deliverAuthEmail({
      from: this.config.get<string>('EMAIL_FROM') || 'onboarding@resend.dev',
      to: normalizedEmail,
      subject: 'Recuperação de Senha - NexoGestao',
      html: `<p>Você solicitou a recuperação de senha. Clique no link abaixo para redefinir:</p><a href="${resetLink}">${resetLink}</a><p>Este link expira em 1 hora.</p>`,
    })
  }

  /**
   * Pads the answer to the configured floor, measured from the account lookup. Requests that
   * already took longer (slow provider) are not delayed further.
   */
  private async waitForEmailResponseFloor(startedAt: number) {
    const remaining = this.emailResponseFloorMs - (performance.now() - startedAt)
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
  }

  onModuleInit() {
    // Prepare the dummy hash at boot so no request pays for creating it.
    void dummyBcryptHash().catch(() => this.logger.warn('[auth] dummy_hash_warmup_failed'))
  }

  async resetPassword(token: string, password: string) {
    const normalizedToken = (typeof token === 'string' ? token : '').trim()

    if (!normalizedToken) {
      throw new BadRequestException('Token é obrigatório')
    }

    if (!password || password.length < 8) {
      throw new BadRequestException('A senha precisa ter ao menos 8 caracteres')
    }

    const resetToken = this.hashToken(normalizedToken)
    const user = await this.prisma.user.findFirst({
      where: { resetToken, active: true, resetTokenExpiresAt: { gt: new Date() } },
    })

    if (!user) {
      throw new UnauthorizedException('Token inválido ou expirado')
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS)

    await this.prisma.$transaction(async (tx) => {
      await holdOrganization(tx, user.orgId)
      const updated = await tx.user.updateMany({
        where: { id: user.id, active: true, resetToken, resetTokenExpiresAt: { gt: new Date() } },
        data: {
          password: hashedPassword,
          sessionVersion: { increment: 1 },
          resetToken: null,
          resetTokenExpiresAt: null,
          // O link chegou ao e-mail da conta e a senha anterior deixou de valer: o e-mail está comprovado.
          ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date(), emailVerifyTokenHash: null, emailVerifyTokenExpiresAt: null }),
        },
      })
      if (updated.count !== 1) {
        throw new UnauthorizedException('Token inválido ou expirado')
      }
      await markSessionsRevoked(tx, user.id, user.orgId, 'PASSWORD_RESET')
      await tx.auditEvent.create({
        data: {
          orgId: user.orgId, action: 'PASSWORD_RESET', actorUserId: user.id, entityType: 'USER', entityId: user.id,
          context: 'Senha redefinida pelo link enviado ao e-mail', metadata: { emailVerified: !user.emailVerifiedAt },
        },
      })
    })

    return {
      success: true,
      message: 'Senha redefinida com sucesso.',
    }
  }

  async login(email: string, password: string) {
    const normalizedEmail = (typeof email === 'string' ? email : '').trim().toLowerCase()

    if (!normalizedEmail) {
      throw new BadRequestException('Email é obrigatório')
    }

    if (!password) {
      throw new BadRequestException('Senha é obrigatória')
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { person: true },
    })

    // Exactly one bcrypt comparison on every path (dummy hash when there is no usable account).
    const valid = await compareSecretOrDummy(password, user?.password)

    if (!user || !valid) {
      throw new UnauthorizedException({ message: INVALID_CREDENTIALS_MESSAGE, code: INVALID_CREDENTIALS_CODE })
    }

    // From here on the caller proved the password: account state can be explained.
    if (!user.active) {
      throw new UnauthorizedException('Conta não ativada')
    }

    if (!user.person || !user.person.active) {
      throw new UnauthorizedException('Usuário sem identidade operacional ativa')
    }

    const bypassEmailVerification =
      !this.enforceEmailVerification ||
      this.emailVerificationBypass.has(normalizedEmail)

    if (!user.emailVerifiedAt && !bypassEmailVerification) {
      throw new UnauthorizedException({
        message:
          'E-mail ainda não verificado. Confirme seu e-mail para concluir o login.',
        code: 'EMAIL_NOT_VERIFIED',
        canResendVerification: true,
        email: normalizedEmail,
      })
    }

    const result = await this.createSessionPayload(user)

    try {
      const loginEvent = (UsageMetricEvent as any)?.LOGIN ?? 'LOGIN'

      await this.analytics.track({
        orgId: user.orgId,
        userId: user.id,
        event: loginEvent as any,
        metadata: { role: user.role },
      })
    } catch (error) {
      this.logger.warn(
        `Falha ao registrar analytics de login: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }

    return {
      success: true,
      message: 'Login efetuado com sucesso.',
      requiresEmailVerification: !user.emailVerifiedAt,
      emailVerificationBypassApplied:
        !user.emailVerifiedAt && bypassEmailVerification,
      ...result,
    }
  }

  /** Sessão aberta em quem confirma o e-mail; sem sessão válida, `null`. */
  async sessionProof(authorization: unknown): Promise<SessionProof | null> {
    const token = typeof authorization === 'string' ? /^Bearer (\S+)$/i.exec(authorization)?.[1] : undefined
    if (!token) return null
    try {
      return actorSession(await validatePersistedSession(this.prisma, this.jwt.verify(token)))
    } catch (error) {
      if (error instanceof UnauthorizedException || /^(JsonWebToken|TokenExpired|NotBefore)Error$/.test((error as Error)?.name)) return null
      throw error
    }
  }

  /**
   * CFG-01: abrir o link prova o e-mail, mas não quem criou a conta. Só confirma com a sessão da própria conta ou a
   * senha dela; quem não tem nenhuma das duas usa "Esqueci minha senha", que troca a senha e encerra as sessões.
   */
  async verifyEmail(rawToken: string, proof: { session?: SessionProof | null; password?: string } = {}) {
    const token = (rawToken ?? '').trim()
    if (!token) {
      throw new BadRequestException('Token é obrigatório')
    }

    const tokenHash = this.hashToken(token)
    const user = await this.prisma.user.findFirst({
      where: {
        active: true,
        emailVerifyTokenHash: tokenHash,
        emailVerifyTokenExpiresAt: {
          gt: new Date(),
        },
      },
    })

    if (!user) {
      throw new UnauthorizedException('Token inválido ou expirado')
    }

    const session = proof.session?.userId === user.id ? proof.session : null
    const expired = () => session?.exp != null && session.exp * 1000 <= Date.now()
    if (!session) {
      if (!proof.password) {
        throw new ForbiddenException({ code: 'EMAIL_CONFIRMATION_PROOF_REQUIRED', message: 'Informe a senha da conta para confirmar o e-mail.' })
      }
      if (!(await compareSecretOrDummy(proof.password, user.password))) {
        throw new ForbiddenException({ code: 'EMAIL_CONFIRMATION_PASSWORD_INVALID', message: 'Senha incorreta. Se você não criou esta conta ou não lembra a senha, use "Esqueci minha senha".' })
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await holdOrganization(tx, user.orgId)
      // Trava a conta e confere tudo de novo: prazo, acesso e a prova usada podem ter mudado desde a leitura.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`
      if (session?.sid) {
        const live = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "UserSession" WHERE id = ${session.sid} AND "userId" = ${user.id} AND "revokedAt" IS NULL
            AND "expiresAt" > clock_timestamp() AT TIME ZONE 'UTC' FOR UPDATE`
        if (!live.length) throw new UnauthorizedException('Sessão revogada. Entre novamente.')
      }
      if (expired()) throw new UnauthorizedException('Sessão revogada. Entre novamente.')
      const confirmed = await tx.user.updateMany({
        where: {
          id: user.id, active: true, person: { is: { active: true } },
          emailVerifyTokenHash: tokenHash, emailVerifyTokenExpiresAt: { gt: new Date() },
          // A senha conferida precisa ser a que ainda vale; a sessão usada, da versão atual.
          ...(session ? { sessionVersion: session.sessionVersion } : { password: user.password }),
        },
        data: { emailVerifiedAt: new Date(), emailVerifyTokenHash: null, emailVerifyTokenExpiresAt: null },
      })
      if (confirmed.count !== 1) throw new UnauthorizedException('Token inválido ou expirado')
      await tx.auditEvent.create({
        data: {
          orgId: user.orgId, action: 'IDENTITY_VERIFIED', actorUserId: user.id, entityType: 'USER', entityId: user.id,
          context: 'E-mail confirmado pelo link', metadata: { method: session ? 'LINK_SESSION' : 'LINK_PASSWORD' },
        },
      })
    })

    return {
      success: true,
      message: 'E-mail confirmado com sucesso.',
    }
  }

  async resendEmailVerification(email: string) {
    const normalizedEmail = (typeof email === 'string' ? email : '').trim().toLowerCase()
    if (!normalizedEmail) {
      throw new BadRequestException('Email é obrigatório')
    }

    this.ensureEmailAvailable()
    const startedAt = performance.now()
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, email: true, active: true, emailVerifiedAt: true },
    })
    // Conta inativa e convite pendente recebem a mesma resposta, sem link: confirmar não ativa acesso.
    if (user?.active && !user.emailVerifiedAt) {
      try {
        await this.sendVerificationEmail(user.id, normalizedEmail)
      } catch {
        this.logger.error('[auth-email] verification_delivery_failed')
      }
    }
    await this.waitForEmailResponseFloor(startedAt)
    return this.emailRequestAcknowledgement()
  }

  private ensureEmailAvailable() {
    if (!this.resend) throw new ServiceUnavailableException('Serviço de e-mail indisponível no momento. Tente novamente mais tarde.')
  }

  private emailRequestAcknowledgement() {
    return { success: true, message: 'Solicitação recebida. Verifique seu e-mail e a pasta de spam. Se o link não chegar, tente novamente mais tarde.' }
  }

  private async deliverAuthEmail(input: Parameters<Resend['emails']['send']>[0]) {
    this.ensureEmailAvailable()
    try {
      const result = await this.resend!.emails.send(input)
      if (result.error || !result.data?.id) throw new Error('delivery_rejected')
    } catch {
      // Never log provider response bodies or exception text: they may contain
      // recipients, links or credentials. Callers record a bounded reason code.
      throw new ServiceUnavailableException('Não foi possível enviar o e-mail no momento.')
    }
  }

  async sendVerificationEmail(userId: string, email: string): Promise<'sent' | 'provider_unavailable'> {
    if (!this.resend) {
      this.logger.warn(
        // §38: identify the user by id only — the address is personal data and logs leave the database (AUD-05/13).
        `RESEND_API_KEY ausente. Verificação de e-mail não enviada (userId=${userId}).`,
      )
      return 'provider_unavailable'
    }

    const rawToken = uuidv4()
    const tokenHash = this.hashToken(rawToken)
    const expiresAt = new Date()
    expiresAt.setHours(expiresAt.getHours() + 24)

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        emailVerifyTokenHash: tokenHash,
        emailVerifyTokenExpiresAt: expiresAt,
      },
    })

    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') || 'http://localhost:3010'
    const verifyLink = `${frontendUrl}/auth/confirm-email?token=${rawToken}`

    await this.deliverAuthEmail({
      from: this.config.get<string>('EMAIL_FROM') || 'onboarding@resend.dev',
      to: email,
      subject: 'Confirme seu e-mail - NexoGestao',
      html: `<p>Confirme seu e-mail para proteger sua conta:</p><a href="${verifyLink}">${verifyLink}</a><p>Este link expira em 24 horas.</p>`,
    })
    return 'sent'
  }

  /**
   * F2 · Lote 12 — encerra todas as sessões da própria conta (todos os aparelhos, inclusive o atual). As sessões
   * carregam `sessionVersion`; incrementá-la invalida todos os tokens já emitidos na próxima requisição.
   */
  async revokeAllSessions(params: ActorSession) {
    await this.prisma.$transaction(async (tx) => {
      await assertOwnSession(tx, params)
      const updated = await tx.user.updateMany({
        where: { id: params.userId, orgId: params.orgId, active: true },
        data: { sessionVersion: { increment: 1 } },
      })
      if (updated.count !== 1) throw new UnauthorizedException('Sessão inválida')
      await markSessionsRevoked(tx, params.userId, params.orgId, 'ALL_SESSIONS')
      await tx.auditEvent.create({
        data: { orgId: params.orgId, action: 'SESSIONS_REVOKED', actorUserId: params.userId, actorPersonId: params.personId, entityType: 'USER', entityId: params.userId, context: 'Sessões encerradas em todos os aparelhos' },
      })
    })
    return { revoked: true }
  }

  /**
   * F2 · Lote 12 — troca de senha pela própria pessoa; confere a senha atual e encerra as outras sessões.
   * A prova aqui é a senha atual, conferida de novo na gravação, e não a sessão: quem sabe a senha pode trocá-la mesmo
   * que este aparelho tenha sido encerrado durante o pedido. É a mesma prova que permitiria entrar de novo.
   */
  async changePassword(params: { userId: string; orgId: string; personId?: string | null; currentPassword: string; newPassword: string }) {
    const user = await this.prisma.user.findFirst({ where: { id: params.userId, orgId: params.orgId, active: true }, select: { id: true, password: true } })
    if (!user) throw new UnauthorizedException('Sessão inválida')
    if (!user.password) {
      throw new BadRequestException({ code: 'PASSWORD_NOT_SET', message: 'Esta conta entra com o Google e não tem senha. Para criar uma, use "Esqueci minha senha" na tela de entrada.' })
    }
    if (!(await bcrypt.compare(params.currentPassword, user.password))) {
      throw new BadRequestException({ code: 'CURRENT_PASSWORD_INVALID', message: 'Senha atual incorreta.' })
    }
    if (params.currentPassword === params.newPassword) {
      throw new BadRequestException({ code: 'PASSWORD_UNCHANGED', message: 'A nova senha precisa ser diferente da atual.' })
    }
    const hashed = await bcrypt.hash(params.newPassword, BCRYPT_ROUNDS)
    // Uma operação só: senha, sessões e Auditoria valem juntas. A senha conferida precisa ser a que ainda está gravada.
    await this.prisma.$transaction(async (tx) => {
      await holdOrganization(tx, params.orgId)
      const updated = await tx.user.updateMany({
        where: { id: user.id, orgId: params.orgId, active: true, password: user.password },
        data: { password: hashed, resetToken: null, resetTokenExpiresAt: null, sessionVersion: { increment: 1 } },
      })
      if (updated.count !== 1) {
        throw new ConflictException({ code: 'PASSWORD_CHANGED_ELSEWHERE', message: 'A senha foi alterada em outra operação. Entre novamente.' })
      }
      await markSessionsRevoked(tx, user.id, params.orgId, 'PASSWORD_CHANGED')
      await tx.auditEvent.create({
        data: { orgId: params.orgId, action: 'PASSWORD_CHANGED', actorUserId: params.userId, actorPersonId: params.personId ?? null, entityType: 'USER', entityId: params.userId, context: 'Senha alterada pela própria pessoa' },
      })
    })
    return { changed: true, sessionsRevoked: true }
  }

  /** F2 · Lote 12.1 — sessões abertas da própria conta (aparelho, entrada e último acesso). */
  async listSessions(params: { userId: string; orgId: string; currentSid?: string | null; withMore?: boolean }) {
    const user = await this.prisma.user.findFirst({ where: { id: params.userId, orgId: params.orgId }, select: { sessionVersion: true } })
    if (!user) throw new UnauthorizedException('Sessão inválida')
    const rows = await this.prisma.$queryRaw<Array<{ id: string; deviceLabel: string | null; createdAt: Date; lastSeenAt: Date; expiresAt: Date }>>`
      SELECT id, "deviceLabel", "createdAt", "lastSeenAt", "expiresAt" FROM "UserSession"
      WHERE "userId" = ${params.userId} AND "orgId" = ${params.orgId} AND "revokedAt" IS NULL
        AND "expiresAt" > now() AT TIME ZONE 'UTC' AND "sessionVersion" = ${user.sessionVersion}
      ORDER BY "lastSeenAt" DESC LIMIT 21`
    return {
      // Mais de 20: a tela avisa. "Encerrar todas" alcança também as que não aparecem. Lista completa no CFG-04.
      // Só para quem pede: o BFF anterior recusa campo que não conhece, e API e web não são publicadas juntas.
      ...(params.withMore ? { hasMore: rows.length > 20 } : {}),
      sessions: rows.slice(0, 20).map(row => ({ ...row, current: row.id === params.currentSid })),
      // Entradas anteriores a esta versão não aparecem na lista; "Encerrar todas" também as encerra.
      currentTracked: Boolean(params.currentSid),
    }
  }

  /** F2 · Lote 12.1 — encerra uma sessão da própria conta (outro aparelho ou esta). */
  async revokeSession(params: ActorSession & { sessionId: string }) {
    await this.prisma.$transaction(async (tx) => {
      await assertOwnSession(tx, params)
      const changed = await tx.$executeRaw`
        UPDATE "UserSession" SET "revokedAt" = now() AT TIME ZONE 'UTC', "revokedReason" = 'REVOKED_BY_USER'
        WHERE id = ${params.sessionId} AND "userId" = ${params.userId} AND "orgId" = ${params.orgId} AND "revokedAt" IS NULL`
      if (changed !== 1) throw new NotFoundException('Sessão não encontrada')
      await tx.auditEvent.create({
        data: { orgId: params.orgId, action: 'SESSION_REVOKED', actorUserId: params.userId, actorPersonId: params.personId, entityType: 'USER_SESSION', entityId: params.sessionId, context: 'Sessão encerrada pela própria pessoa' },
      })
    })
    return { revoked: true }
  }

  /** F2 · Lote 12.1 — "Sair": encerra no servidor só a sessão deste token; repetir não é erro (tokens antigos, sem sessão, só expiram). */
  async logout(params: { userId: string; orgId: string; sid?: string | null }) {
    if (!params.sid) return { revoked: false, reason: 'LEGACY_TOKEN' as const }
    await this.prisma.$executeRaw`
      UPDATE "UserSession" SET "revokedAt" = now() AT TIME ZONE 'UTC', "revokedReason" = 'LOGOUT'
      WHERE id = ${params.sid} AND "userId" = ${params.userId} AND "orgId" = ${params.orgId} AND "revokedAt" IS NULL`
    return { revoked: true }
  }
}
