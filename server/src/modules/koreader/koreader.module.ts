import { KoreaderDeliverySettingsService } from './koreader-delivery-settings.service';
import { KoreaderDeliverySettingsController } from './koreader-delivery-settings.controller';
import { KoreaderCopyService } from './koreader-copy.service';
import { KoreaderDeliveryService } from './koreader-delivery.service';
import { KoreaderDeliverySchedulerService } from './koreader-delivery-scheduler.service';
import { KoreaderDeliveryExecutionService } from './koreader-delivery-execution.service';
import { KoreaderDeliveryAccessService } from './koreader-delivery-access.service';
import { KoreaderDeliveryController, KoreaderPluginDeliveryController } from './koreader-delivery.controller';
import { KoreaderCopiesController, KoreaderPluginCopiesController } from './koreader-copy.controller';
import { CollectionModule } from '../collection/collection.module';
import { KoreaderOrderController } from './koreader-order.controller';
import { Module } from '@nestjs/common';
import { BookRevisionModule } from '../book-revision/book-revision.module';
import { KoreaderReadingController } from './koreader-reading.controller';
import { KoreaderReadingService } from './koreader-reading.service';

import { CommonModule } from '../../common/common.module';
import { AchievementModule } from '../achievement/achievement.module';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { AnnotationModule } from '../annotation/annotation.module';
import { AuthorsModule } from '../authors/authors.module';
import { BookmarkModule } from '../bookmark/bookmark.module';
import { BookModule } from '../book/book.module';
import { BrowseCountsModule } from '../browse-counts/browse-counts.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { OpdsModule } from '../opds/opds.module';
import { PositionConverterModule } from '../position-converter/position-converter.module';
import { ReadingSessionModule } from '../reading-session/reading-session.module';
import { RecommendationModule } from '../recommendation/recommendation.module';
import { UserModule } from '../user/user.module';
import { UserBookNoteModule } from '../user-book-note/user-book-note.module';
import { UserBookStatusModule } from '../user-book-status/user-book-status.module';
import { KoreaderAnnotationExchangeService } from './koreader-annotation-exchange.service';
import { KoreaderAuthFailureLimiter } from './koreader-auth-failure-limiter';
import { KoreaderAuthGuard } from './koreader-auth.guard';
import { KoreaderBookmarkExchangeService } from './koreader-bookmark-exchange.service';
import { KoreaderBookmarkRepository } from './koreader-bookmark.repository';
import { KoreaderCatalogController } from './koreader-catalog.controller';
import { KoreaderCatalogService } from './koreader-catalog.service';
import { KoreaderPackageService } from './koreader-package.service';
import { KoreaderChapterExtractorService } from './koreader-chapter-extractor.service';
import { KoreaderChapterService } from './koreader-chapter.service';
import { KoreaderController } from './koreader.controller';
import { KoreaderCopiedStatsRepairService } from './koreader-copied-stats-repair.service';
import { KoreaderHashLinkService } from './koreader-hash-link.service';
import { KoreaderPluginAnnotationService } from './koreader-plugin-annotation.service';
import { KoreaderPluginController } from './koreader-plugin.controller';
import { KoreaderPluginRepository } from './koreader-plugin.repository';
import { KoreaderPluginService } from './koreader-plugin.service';
import { KoreaderRepository } from './koreader.repository';
import { KoreaderService } from './koreader.service';
import { KoreaderStatsService } from './koreader-stats.service';
import { KoreaderSyncEstimateCleanupService } from './koreader-sync-estimate-cleanup.service';

@Module({
  imports: [
    CollectionModule,
    CommonModule,
    UserModule,
    UserBookNoteModule,
    UserBookStatusModule,
    AchievementModule,
    AppSettingsModule,
    AnnotationModule,
    AuthorsModule,
    BookModule,
    BookRevisionModule,
    BookmarkModule,
    BrowseCountsModule,
    DashboardModule,
    OpdsModule,
    PositionConverterModule,
    ReadingSessionModule,
    RecommendationModule,
  ],
  controllers: [
    KoreaderOrderController,
    KoreaderDeliverySettingsController,
    KoreaderDeliveryController,
    KoreaderPluginDeliveryController,
    KoreaderCopiesController,
    KoreaderPluginCopiesController,
    KoreaderController,
    KoreaderPluginController,
    KoreaderCatalogController,
    KoreaderReadingController,
  ],
  providers: [
    KoreaderDeliverySettingsService,
    KoreaderDeliverySchedulerService,
    KoreaderDeliveryService,
    KoreaderDeliveryExecutionService,
    KoreaderDeliveryAccessService,
    KoreaderCopyService,
    KoreaderService,
    KoreaderReadingService,
    KoreaderHashLinkService,
    KoreaderRepository,
    KoreaderAuthFailureLimiter,
    KoreaderAuthGuard,
    KoreaderCatalogService,
    KoreaderPackageService,
    KoreaderChapterService,
    KoreaderChapterExtractorService,
    KoreaderPluginService,
    KoreaderPluginRepository,
    KoreaderPluginAnnotationService,
    KoreaderAnnotationExchangeService,
    KoreaderBookmarkExchangeService,
    KoreaderBookmarkRepository,
    KoreaderStatsService,
    KoreaderSyncEstimateCleanupService,
    KoreaderCopiedStatsRepairService,
  ],
  exports: [KoreaderService, KoreaderRepository],
})
export class KoreaderModule {}
