import { Module } from '@nestjs/common';
import { RetentionReportService } from './retention-report.service'
import { RetentionReportController } from './retention-report.controller'
import { OrganizationSettingsService } from './organization-settings.service';
import { OrganizationSettingsController } from './organization-settings.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [PrismaModule, SubscriptionsModule, AuthModule],
  providers: [OrganizationSettingsService, RetentionReportService],
  controllers: [OrganizationSettingsController, RetentionReportController],
  exports: [OrganizationSettingsService],
})
export class OrganizationSettingsModule {}
