import { Body, Controller, Get, Post, Request, UseGuards } from '@nestjs/common'
import { actorSession } from '../auth/actor-session'
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard'
import { ActiveUserGuard } from '../auth/guards/active-user.guard'
import { RolesGuard } from '../auth/guards/roles.guard'
import { Roles } from '../auth/decorators/roles.decorator'
import { AccessReviewService } from './access-review.service'
import { CompleteAccessReviewDto } from './dto/complete-access-review.dto'

@Controller('auth/organization/access-review')
@UseGuards(JwtAuthGuard, ActiveUserGuard, RolesGuard)
@Roles('ADMIN')
export class AccessReviewController {
  constructor(private readonly review: AccessReviewService) {}

  @Get()
  get(@Request() req: any) {
    return this.review.get(req.user.orgId, req.user.sub)
  }

  @Post('complete')
  complete(@Request() req: any, @Body() body: CompleteAccessReviewDto) {
    return this.review.complete(req.user.orgId, actorSession(req.user), body.snapshot)
  }
}
