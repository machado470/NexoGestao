import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { sanitizeSentryEvent } from './sentry-sanitize'

/**
 * SentryService — Wrapper para integração com Sentry.
 * Inicializa o Sentry se SENTRY_DSN estiver configurado.
 * Captura exceções, performance e contexto de org/request.
 */
@Injectable()
export class SentryService implements OnModuleInit {
  private readonly logger = new Logger(SentryService.name)
  private sentry: any = null
  private initialized = false

  constructor(private readonly config: ConfigService) {}

  async onModuleInit() {
    const dsn = this.config.get<string>('SENTRY_DSN')
    if (!dsn) {
      this.logger.warn('[OPTIONAL][optional-disabled] SENTRY_DSN não configurado — monitoramento desativado')
      return
    }

    try {
      const Sentry = await import('@sentry/node')
      const { nodeProfilingIntegration } = await import('@sentry/profiling-node')

      Sentry.init({
        dsn,
        environment: this.config.get<string>('SENTRY_ENVIRONMENT', 'production'),
        tracesSampleRate: parseFloat(
          this.config.get<string>('SENTRY_TRACES_SAMPLE_RATE', '0.1'),
        ),
        profilesSampleRate: 0.1,
        integrations: [
          nodeProfilingIntegration(),
        ],
        // §37 (AUD-35): credentials, request bodies, personal data and amounts never leave for monitoring.
        beforeSend: (event) => sanitizeSentryEvent(event as any),
        beforeSendTransaction: (event) => sanitizeSentryEvent(event as any),
        sendDefaultPii: false,
      })

      this.sentry = Sentry
      this.initialized = true
      if (
        process.env.RAILWAY_ENVIRONMENT_ID === '4404d464-ae93-4c54-9e1e-a7d10b6331f1' &&
        this.config.get<string>('SENTRY_ENVIRONMENT') === 'qa-lote39'
      ) {
        Sentry.withScope((scope) => {
          scope.setTag('test', 'b2-railway-runtime')
          Sentry.captureException(new Error('NexoGestao B2 QA Railway runtime 20261204'))
        })
      }
      this.logger.log(`[BOOT] Sentry inicializado (env: ${this.config.get('SENTRY_ENVIRONMENT', 'production')})`)
    } catch (err) {
      this.logger.warn(`[OPTIONAL][WARN-LOCAL] Falha ao inicializar Sentry: ${err.message}`)
    }
  }

  /**
   * Captura uma exceção no Sentry com contexto adicional
   */
  captureException(error: Error, context?: Record<string, any>): string | undefined {
    if (!this.initialized || !this.sentry) return undefined

    return this.sentry.withScope((scope: any) => {
      if (context) {
        scope.setExtras(context)
      }
      return this.sentry.captureException(error)
    })
  }

  /**
   * Define o contexto do usuário/org para o Sentry
   */
  setUserContext(userId: string, orgId: string, email?: string) {
    if (!this.initialized || !this.sentry) return

    // §37 (AUD-35): identified by id and organization; the e-mail stays in Nexo (kept in the signature for callers).
    void email
    this.sentry.setUser({ id: userId, orgId })
    this.sentry.setTag('orgId', orgId)
  }

  /**
   * Adiciona o requestId como tag no Sentry
   */
  setRequestContext(requestId: string, orgId?: string) {
    if (!this.initialized || !this.sentry) return

    this.sentry.setTag('requestId', requestId)
    if (orgId) this.sentry.setTag('orgId', orgId)
  }

  /**
   * Captura uma mensagem informativa no Sentry
   */
  captureMessage(message: string, level: 'info' | 'warning' | 'error' = 'info') {
    if (!this.initialized || !this.sentry) return

    this.sentry.captureMessage(message, level)
  }

  get isInitialized(): boolean {
    return this.initialized
  }
}
