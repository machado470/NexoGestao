import type { Request } from 'express'
import { validateRequestSession } from './request-session'
import { Injectable } from '@nestjs/common'
import { PassportStrategy } from '@nestjs/passport'
import { ExtractJwt, Strategy } from 'passport-jwt'
import { ConfigService } from '@nestjs/config'
import { resolveJwtSecret } from './jwt-secret'
import { PrismaService } from '../prisma/prisma.service'

const bearerToken = ExtractJwt.fromAuthHeaderAsBearerToken()

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService, private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: bearerToken,
      passReqToCallback: true,
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(config),
    })
  }

  async validate(req: Request, payload: any) {
    return validateRequestSession(this.prisma, req as any, bearerToken(req) ?? '', payload)
  }
}
