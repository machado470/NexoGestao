import { Module } from '@nestjs/common';
import { RetentionReportService } from './retention-report.service'
import { RetentionReportController } from './retention-report.controller'
import { StorageService } from './storage.service'
import { PlatformStorageController, StorageController } from './storage.controller'
import { OrganizationSettingsService } from './organization-settings.service';
import { OrganizationSettingsController } from './organization-settings.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [PrismaModule, SubscriptionsModule, AuthModule],
  providers: [OrganizationSettingsService, RetentionReportService, StorageService],
  controllers: [OrganizationSettingsController, RetentionReportController, StorageController, PlatformStorageController],
  exports: [OrganizationSettingsService],
})
export class OrganizationSettingsModule {}
