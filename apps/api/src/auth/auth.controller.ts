import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { AuthGuard } from '@nestjs/passport'
import { Throttle } from '@nestjs/throttler'
import { ANONYMOUS_THROTTLER, AUTH_ANONYMOUS_LIMIT, MINUTE_MS, SensitiveThrottle, accountEmailTracker, bodyIdTokenTracker, bodyTokenTracker } from '../common/throttling/throttling'

import { AuthService } from './auth.service'
import { GoogleLoginDto } from './dto/google-login.dto'
import { AuthEmailDto, ChangePasswordDto, LoginDto, RegisterDto, ResetPasswordDto, VerifyEmailDto } from './dto/auth-request.dto'
import { JwtAuthGuard } from './guards/jwt-auth.guard'
import { GOOGLE_EMAIL_NOT_AUTHORITATIVE_CODE } from './google-authority'
import { GoogleIdTokenVerifier } from './google-id-token-verifier'
import { actorSession } from './actor-session'
import { Public } from './decorators/public.decorator'
import { Roles } from './decorators/roles.decorator'
import { readGoogleOAuthEnv } from '../common/config/google-oauth-env'

// F2 · Lote 13 (revisão Codex): segurança da própria conta vale para todo papel autenticado. O JwtAuthGuard
// recusa CONTRACTOR onde o handler não o declara; sem isto, logout, sessões e troca de senha davam 403 e o "Sair"
// apagava só o cookie. Não há RolesGuard nestas rotas: a lista completa só libera o CONTRACTOR.
const ACCOUNT_OWNER_ROLES = ['ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR'] as const

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
    private readonly googleTokens: GoogleIdTokenVerifier,
  ) {}

  private ensureGoogleOAuthEnabled() {
    const googleOAuthEnv = readGoogleOAuthEnv(this.config)

    if (!googleOAuthEnv.clientId || !googleOAuthEnv.clientSecret || !googleOAuthEnv.redirectUrl) {
      throw new ServiceUnavailableException(
        'Login com Google não está configurado neste ambiente.',
      )
    }
  }

  private readSafeRedirect(redirect: unknown) {
    if (typeof redirect !== 'string') return null
    const value = redirect.trim()
    if (!value.startsWith('/')) return null
    if (value.startsWith('//')) return null
    if (value.startsWith('/login')) return null
    if (value.startsWith('/register')) return null
    if (value.startsWith('/forgot-password')) return null
    if (value.startsWith('/reset-password')) return null
    return value
  }

  private decodeOAuthState(state: unknown): { redirect: string } | null {
    if (typeof state !== 'string' || !state.trim()) return null
    try {
      const parsed = JSON.parse(
        Buffer.from(state.trim(), 'base64url').toString('utf8'),
      ) as { redirect?: unknown }

      const redirect = this.readSafeRedirect(parsed?.redirect)
      if (!redirect) return null
      return { redirect }
    } catch {
      return null
    }
  }

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS, getTracker: accountEmailTracker }, [ANONYMOUS_THROTTLER]: { limit: AUTH_ANONYMOUS_LIMIT, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async register(
    @Body()
    body: RegisterDto,
  ) {
    return this.auth.register(body)
  }

  @Public()
  @Post('login')
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS, getTracker: accountEmailTracker }, [ANONYMOUS_THROTTLER]: { limit: AUTH_ANONYMOUS_LIMIT, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async login(@Body() body: LoginDto) {
    return this.auth.login(body.email, body.password)
  }

  @Public()
  @Get('google')
  @UseGuards(AuthGuard('google'))
  async googleAuth(@Request() _req: any) {
    this.ensureGoogleOAuthEnabled()
    return
  }

  @Public()
  @Post('google/bff-login')
  @Throttle({ default: { limit: 10, ttl: MINUTE_MS, getTracker: bodyIdTokenTracker }, [ANONYMOUS_THROTTLER]: { limit: AUTH_ANONYMOUS_LIMIT, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async googleBffLogin(
    @Body() body: GoogleLoginDto,
  ) {
    const profile = await this.googleTokens.verify(body.idToken)
    return this.auth.validateGoogleUser(profile)
  }

  @Public()
  @Get('google/status')
  @Throttle({ default: { limit: 120, ttl: MINUTE_MS } })
  googleStatus() {
    const googleOAuthEnv = readGoogleOAuthEnv(this.config)
    const configured = Boolean(
      googleOAuthEnv.clientId &&
        googleOAuthEnv.clientSecret &&
        googleOAuthEnv.redirectUrl,
    )

    return {
      configured,
      status: configured ? 'configured' : 'missing',
      missing: {
        clientId: !googleOAuthEnv.clientId,
        clientSecret: !googleOAuthEnv.clientSecret,
        redirectUrl: !googleOAuthEnv.redirectUrl,
      },
      message: configured
        ? 'Google OAuth configurado.'
        : 'Google OAuth não configurado neste ambiente.',
    }
  }

  @Public()
  @Get('google/callback')
  @UseGuards(AuthGuard('google'))
  async googleAuthRedirect(@Request() req: any, @Res() res: any) {
    this.ensureGoogleOAuthEnabled()
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') || 'http://localhost:3010'
    let result: Awaited<ReturnType<AuthService['validateGoogleUser']>>
    try {
      result = await this.auth.validateGoogleUser(req.user)
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error
      // É o navegador da pessoa: volta para a entrada com a orientação, não com o erro bruto da API.
      const { code } = error.getResponse() as { code?: string }
      const loginUrl = new URL('/login', frontendUrl)
      loginUrl.searchParams.set('error', code === GOOGLE_EMAIL_NOT_AUTHORITATIVE_CODE ? 'google_email_not_authoritative' : 'google_oauth_callback_failed')
      return res.redirect(loginUrl.toString())
    }
    const callbackUrl = new URL('/auth/callback', frontendUrl)
    callbackUrl.searchParams.set('token', result.token)

    const decodedState = this.decodeOAuthState(req.query?.state)
    if ('credentialsReset' in result && result.credentialsReset) {
      // Mesmo destino do fluxo pelo BFF: o perfil explica que a senha antiga deixou de valer.
      callbackUrl.searchParams.set('redirect', '/profile?senha=anulada')
    } else if (decodedState?.redirect) {
      callbackUrl.searchParams.set('redirect', decodedState.redirect)
    }

    return res.redirect(callbackUrl.toString())
  }

  /** F2 · Lote 12.1: sessões abertas da própria conta, com aparelho, entrada e último acesso. */
  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  @Roles(...ACCOUNT_OWNER_ROLES)
  async listSessions(@Request() req: any, @Query('include') include?: string) {
    return this.auth.listSessions({ userId: req.user.sub, orgId: req.user.orgId, currentSid: req.user.sid ?? null, withMore: include === 'more' })
  }

  /** F2 · Lote 12.1: encerra uma sessão da própria conta. */
  @Delete('sessions/:id')
  @UseGuards(JwtAuthGuard)
  @Roles(...ACCOUNT_OWNER_ROLES)
  @Throttle({ default: { limit: 20, ttl: MINUTE_MS } })
  async revokeSession(@Request() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.revokeSession({ ...actorSession(req.user), sessionId: id })
  }

  /** F2 · Lote 12.1: "Sair" encerra no servidor a sessão deste token. */
  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @Roles(...ACCOUNT_OWNER_ROLES)
  async logout(@Request() req: any) {
    return this.auth.logout({ userId: req.user.sub, orgId: req.user.orgId, sid: req.user.sid ?? null })
  }

  /** F2 · Lote 12: "Encerrar sessões em todos os aparelhos" (Meu perfil). Vale para a própria conta. */
  @Post('sessions/revoke-all')
  @UseGuards(JwtAuthGuard)
  @Roles(...ACCOUNT_OWNER_ROLES)
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS } })
  async revokeAllSessions(@Request() req: any) {
    return this.auth.revokeAllSessions(actorSession(req.user))
  }

  /** F2 · Lote 12: troca de senha em Meu perfil; confere a senha atual e encerra todas as sessões. */
  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @Roles(...ACCOUNT_OWNER_ROLES)
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async changePassword(@Request() req: any, @Body() body: ChangePasswordDto) {
    return this.auth.changePassword({ userId: req.user.sub, orgId: req.user.orgId, personId: req.user.personId ?? null, currentPassword: body.currentPassword, newPassword: body.newPassword })
  }

  @Public()
  @Post('forgot-password')
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS, getTracker: accountEmailTracker }, [ANONYMOUS_THROTTLER]: { limit: AUTH_ANONYMOUS_LIMIT, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async forgotPassword(@Body() body: AuthEmailDto) {
    return this.auth.forgotPassword(body.email)
  }

  @Public()
  @Post('reset-password')
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS, getTracker: bodyTokenTracker }, [ANONYMOUS_THROTTLER]: { limit: AUTH_ANONYMOUS_LIMIT, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async resetPassword(@Body() body: ResetPasswordDto) {
    return this.auth.resetPassword(body.token, body.password)
  }

  @Public()
  @Post('verify-email')
  @Throttle({ default: { limit: 10, ttl: MINUTE_MS, getTracker: bodyTokenTracker }, [ANONYMOUS_THROTTLER]: { limit: AUTH_ANONYMOUS_LIMIT, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async verifyEmail(@Request() req: any, @Body() body: VerifyEmailDto) {
    return this.auth.verifyEmail(body.token, {
      session: await this.auth.sessionProof(req.headers?.authorization),
      password: body.password,
    })
  }

  @Public()
  @Post('resend-email-verification')
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS, getTracker: accountEmailTracker }, [ANONYMOUS_THROTTLER]: { limit: AUTH_ANONYMOUS_LIMIT, ttl: MINUTE_MS } })
  @SensitiveThrottle()
  async resendEmailVerification(@Body() body: AuthEmailDto) {
    return this.auth.resendEmailVerification(body.email)
  }
}
