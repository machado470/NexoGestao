import { Controller, Get, Req, UnauthorizedException, UseGuards } from '@nestjs/common'

import { Roles } from '../auth/decorators/roles.decorator'
import { JwtAuthGuard } from '../auth/jwt-auth.guard'
import { Throttle } from '@nestjs/throttler'
import { PrismaService } from '../prisma/prisma.service'

@Controller('me')
@UseGuards(JwtAuthGuard)
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Roles('ADMIN', 'MANAGER', 'STAFF', 'VIEWER', 'CONTRACTOR')
  // O BFF revalida a sessão em cada consulta; uma tela pode emitir várias consultas.
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  async me(@Req() req: any) {
    const authUser = req.user ?? null
    const orgId = authUser?.orgId ?? null

    // O JwtAuthGuard já revalidou identidade, vínculo, versão e papel no banco
    // para esta requisição. A pergunta não precisa de perfil, e-mail ou onboarding.
    if (req.query?.view === 'luma') {
      if (!authUser?.sub || !orgId || !authUser.role || !authUser.personId) {
        throw new UnauthorizedException('Sessão incompleta')
      }
      return { success: true, data: { user: { id: authUser.sub, orgId, role: authUser.role } } }
    }

    // F2 · Lote 12.1: conta, pessoa e empresa numa consulta só (antes: 3 consultas e o hash da senha lido sem uso).
    if (authUser?.sub && orgId && typeof (this.prisma as any).$queryRaw === 'function') {
      const rows = await this.prisma.$queryRaw<Array<{
        id: string; email: string; role: string; active: boolean; orgId: string
        personId: string | null; personName: string | null; personEmail: string | null; personRole: string | null; personActive: boolean | null
        orgName: string | null; orgSlug: string | null; requiresOnboarding: boolean | null
      }>>`
        SELECT u.id, u.email, u.role::text AS role, u.active, u."orgId",
               p.id AS "personId", p.name AS "personName", p.email AS "personEmail", p.role AS "personRole", p.active AS "personActive",
               o.name AS "orgName", o.slug AS "orgSlug", o."requiresOnboarding"
        FROM "User" u
        LEFT JOIN "Person" p ON p."userId" = u.id
        LEFT JOIN "Organization" o ON o.id = ${orgId}
        WHERE u.id = ${authUser.sub}
        LIMIT 1`
      const row = rows[0]
      if (row && row.orgId !== orgId) throw new UnauthorizedException('Sessão inválida para esta organização')
      return this.present(authUser, orgId, row ? {
        id: row.id, email: row.email, role: row.role, active: row.active, orgId: row.orgId,
        person: row.personId ? { id: row.personId, name: row.personName, email: row.personEmail, role: row.personRole, active: row.personActive } : null,
      } : null, row?.orgName != null ? { name: row.orgName, slug: row.orgSlug, requiresOnboarding: Boolean(row.requiresOnboarding) } : null)
    }

    const user = authUser?.sub
      ? await this.prisma.user.findUnique({
          where: { id: authUser.sub },
          include: {
            person: {
              select: {
                id: true,
                name: true,
                email: true,
                role: true,
                active: true,
              },
            },
          },
        })
      : null

    if (user && orgId && user.orgId !== orgId) {
      throw new UnauthorizedException('Sessão inválida para esta organização')
    }

    const org = orgId
      ? await this.prisma.organization.findUnique({
          where: { id: orgId },
          select: {
            requiresOnboarding: true,
            name: true,
            slug: true,
          },
        })
      : null

    return this.present(authUser, orgId, user, org)
  }

  private present(authUser: any, orgId: string | null, user: any, org: { name: string; slug: string; requiresOnboarding: boolean } | null) {
    const contractor = authUser?.role === 'CONTRACTOR'
    return {
      success: true,
      data: {
        user: user
          ? {
              id: user.id,
              email: user.email,
              role: user.role,
              active: user.active,
              orgId: user.orgId,
              personId: user.person?.id ?? authUser?.personId ?? null,
              person: user.person
                ? {
                    id: user.person.id,
                    name: user.person.name,
                    email: user.person.email,
                    role: user.person.role,
                    active: user.person.active,
                  }
                : null,
            }
          : {
              id: authUser?.sub ?? null,
              email: null,
              role: authUser?.role ?? null,
              active: true,
              orgId,
              personId: authUser?.personId ?? null,
              person: null,
            },
        organization: org
          ? {
              id: orgId,
              name: org.name,
              slug: org.slug,
              requiresOnboarding: org.requiresOnboarding,
            }
          : null,
        operational: {
          state: 'NORMAL',
          severity: 'success',
          message: 'Tudo certo. Nenhuma ação necessária.',
          riskScore: 0,
        },
        pending: {
          count: 0,
          items: [],
        },
        assignments: [],
        requiresOnboarding: org?.requiresOnboarding ?? false,
        redirect: contractor ? '/service-orders/assigned' : org?.requiresOnboarding ? '/onboarding' : '/dashboard',
      },
    }
  }
}
