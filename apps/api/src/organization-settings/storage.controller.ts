import { Controller, Get, Request, UseGuards } from '@nestjs/common'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { isPlatformAdminUser, PlatformAdminGuard } from '../auth/guards/platform-admin.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { StorageService } from './storage.service'

/** TL-09 — armazenamento da própria empresa, somente leitura, para o administrador. */
@Controller('organization-settings/storage')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
@Roles('ADMIN')
export class StorageController {
  constructor(private readonly storage: StorageService) {}

  @Get()
  async own(@Request() req: any) {
    // `platform` só diz à tela se a outra área existe; quem decide o acesso é a guarda da rota abaixo.
    return { ...(await this.storage.organization(req.user.orgId)), platform: isPlatformAdminUser(req.user) }
  }
}

/** Todas as empresas: só operadores da plataforma (PLATFORM_ADMIN_USER_IDS). */
@Controller('admin/storage')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard, PlatformAdminGuard)
export class PlatformStorageController {
  constructor(private readonly storage: StorageService) {}

  @Get()
  @Roles('ADMIN')
  all() {
    return this.storage.platform()
  }
}
