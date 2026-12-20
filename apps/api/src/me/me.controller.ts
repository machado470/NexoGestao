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
