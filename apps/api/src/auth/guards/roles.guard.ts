import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ROLES_KEY, AppRole } from '../decorators/roles.decorator'

// §34 — the OPERADOR/FINANCEIRO aliases (OPERADOR → MANAGER/STAFF, FINANCEIRO → VIEWER) were removed: routes name the
// canonical UserRole values explicitly, so no route grants more than it reads.

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles =
      this.reflector.getAllAndOverride<AppRole[]>(ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? []

    // Se rota não exige role, passa
    if (requiredRoles.length === 0) return true

    const req = context.switchToHttp().getRequest()
    const user = req?.user

    if (!user?.role) {
      throw new ForbiddenException('Sem permissão (role ausente).')
    }

    const userRole = user.role
    const acceptedRoles = new Set<string>(requiredRoles)

    if (userRole === 'ADMIN') return true

    if (!acceptedRoles.has(userRole)) {
      throw new ForbiddenException('Sem permissão (role).')
    }

    return true
  }
}
