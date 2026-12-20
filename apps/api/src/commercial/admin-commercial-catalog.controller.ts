import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common'
import { Roles } from '../auth/decorators/roles.decorator'
import { User } from '../auth/decorators/user.decorator'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { PlatformAdminGuard } from '../auth/guards/platform-admin.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { CommercialCatalogService } from '../common/commercial/commercial-catalog.service'
import { PublishCommercialCatalogDto, RetireCommercialCatalogDto } from './dto/commercial-catalog-decision.dto'

export const COMMERCIAL_CATALOG_PUBLISHING_ENV = 'COMMERCIAL_CATALOG_PUBLISHING_ENABLED'

/** Publicar e retirar exigem liberação explícita do ambiente. Lido a cada pedido; desligado por padrão. */
export function commercialCatalogPublishingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[COMMERCIAL_CATALOG_PUBLISHING_ENV] ?? '').trim().toLowerCase() === 'true'
}

/** Tolerância para relógios ligeiramente diferentes entre o navegador e a API. */
const RETROACTIVE_TOLERANCE_MS = 60_000
const ITEM_KINDS = ['PLAN', 'CORE', 'MODULE', 'ADDON'] as const
type ItemKind = (typeof ITEM_KINDS)[number]

type SessionUser = { userId?: string; orgId?: string; personId?: string | null }

/**
 * Administração comercial do Nexo Modular (MOD-07a).
 *
 * Superfície da plataforma, não de uma organização: exige sessão válida de um
 * ADMIN ativo cujo id está em PLATFORM_ADMIN_USER_IDS. Leitura sempre liberada
 * a esses operadores; publicar e retirar dependem também de
 * COMMERCIAL_CATALOG_PUBLISHING_ENABLED=true, da confirmação do hash revisado e
 * de um motivo, gravado em AuditEvent na mesma transação.
 *
 * Nada aqui altera assinaturas, preços de `Plan` ou a Stripe.
 */
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard, PlatformAdminGuard)
@Controller('admin/commercial/catalog')
export class AdminCommercialCatalogController {
  constructor(private readonly catalog: CommercialCatalogService) {}

  @Get()
  @Roles('ADMIN')
  async overview() {
    const current = await this.catalog.getCurrent()
    return {
      ok: true,
      data: {
        current: {
          version: current.catalog.version,
          status: current.status,
          source: current.source,
          effectiveFrom: current.effectiveFrom,
        },
        publishingEnabled: commercialCatalogPublishingEnabled(),
        versions: await this.catalog.listVersions(),
      },
    }
  }

  @Get('versions/:version')
  @Roles('ADMIN')
  async version(@Param('version') version: string) {
    return { ok: true, data: await this.catalog.getVersionDetail(version) }
  }

  @Get('price-history/:itemKind/:itemKey')
  @Roles('ADMIN')
  async priceHistory(@Param('itemKind') itemKind: string, @Param('itemKey') itemKey: string) {
    const kind = itemKind.toUpperCase()
    if (!ITEM_KINDS.includes(kind as ItemKind)) {
      throw new BadRequestException(`itemKind deve ser um de: ${ITEM_KINDS.join(', ')}`)
    }
    const history = await this.catalog.priceHistory(kind as ItemKind, itemKey)
    return {
      ok: true,
      data: history.map(revision => ({
        amountCents: revision.amountCents,
        source: revision.source,
        recordedAt: revision.recordedAt,
        catalogVersion: revision.catalogVersion,
      })),
    }
  }

  @Post('versions/:version/publish')
  @HttpCode(200)
  @Roles('ADMIN')
  async publish(@Param('version') version: string, @Body() body: PublishCommercialCatalogDto, @User() user: SessionUser) {
    this.assertPublishingEnabled()
    const now = new Date()
    const effectiveFrom = new Date(body.effectiveFrom)
    if (effectiveFrom.getTime() < now.getTime() - RETROACTIVE_TOLERANCE_MS) {
      throw new BadRequestException('A vigência não pode começar no passado.')
    }
    const published = await this.catalog.publish(version, effectiveFrom, now, {
      expectedContentHash: body.contentHash,
      decision: this.decision(user, body.reason),
    })
    return { ok: true, data: this.summary(published) }
  }

  @Post('versions/:version/retire')
  @HttpCode(200)
  @Roles('ADMIN')
  async retire(@Param('version') version: string, @Body() body: RetireCommercialCatalogDto, @User() user: SessionUser) {
    this.assertPublishingEnabled()
    const retired = await this.catalog.retire(version, new Date(), {
      expectedContentHash: body.contentHash,
      decision: this.decision(user, body.reason),
    })
    return { ok: true, data: this.summary(retired) }
  }

  private assertPublishingEnabled() {
    if (!commercialCatalogPublishingEnabled()) {
      throw new ForbiddenException(
        'Publicação do catálogo comercial desativada neste ambiente. A liberação depende de aprovação do proprietário.',
      )
    }
  }

  private decision(user: SessionUser, reason: string) {
    if (!user?.userId || !user.orgId) throw new ForbiddenException('Sessão sem identificação do operador.')
    return { orgId: user.orgId, actorUserId: user.userId, actorPersonId: user.personId ?? null, reason: reason.trim() }
  }

  private summary(row: { version: string; status: string; effectiveFrom: Date | null; effectiveUntil: Date | null; publishedAt: Date | null; retiredAt: Date | null }) {
    return {
      version: row.version,
      status: row.status,
      effectiveFrom: row.effectiveFrom,
      effectiveUntil: row.effectiveUntil,
      publishedAt: row.publishedAt,
      retiredAt: row.retiredAt,
    }
  }
}
