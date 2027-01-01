import { Module } from '@nestjs/common'
import { PrismaModule } from '../prisma/prisma.module'
import { OrganizationMembersController } from './organization-members.controller'
import { OrganizationMembersService } from './organization-members.service'
import { AccessReviewController } from './access-review.controller'
import { AccessReviewService } from './access-review.service'

@Module({ imports: [PrismaModule], controllers: [OrganizationMembersController, AccessReviewController], providers: [OrganizationMembersService, AccessReviewService] })
export class OrganizationMembersModule {}
