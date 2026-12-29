import { CommonModule } from '../../common/common.module';
import { ScribbleController, ScribbleDeviceGuard } from './scribble.controller';
import { ScribbleService } from './scribble.service';
import { TagMatchingModule } from '../tag-matching/tag-matching.module';
import { CollectionModule } from '../collection/collection.module';
import { BookModule } from '../book/book.module';
import { FanfictionReaderService } from './fanfiction-reader.service';
import { FanfictionReaderController } from './fanfiction-reader.controller';
import { FanfictionReviewService } from './fanfiction-review.service';
import { MetadataModule } from '../metadata/metadata.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { fanficfareConfig, storageConfig } from '../../config/config';
import { LibraryModule } from '../library/library.module';
import { UserModule } from '../user/user.module';
import { FanfictionAccessService } from './fanfiction-access.service';
import { FanfictionLocationModule } from './fanfiction-location.module';
import { FanfictionVaultService } from './fanfiction-vault.service';
import { FanfictionController } from './fanfiction.controller';
import { FanfictionJobService } from './fanfiction-job.service';
import { FanfictionWorkerService } from './fanfiction-worker.service';
import { FanfictionLibraryController } from './fanfiction-library.controller';
import { AppSettingsModule } from '../app-settings/app-settings.module';
import { UploadModule } from '../upload/upload.module';
import { BookDockModule } from '../book-dock/book-dock.module';
import { BookRevisionModule } from '../book-revision/book-revision.module';
import { FanfictionSourceService } from './fanfiction-source.service';
import { FanfictionSourceController } from './fanfiction-source.controller';
import { FanfictionImportService } from './fanfiction-import.service';
import { FanfictionUpdateService } from './fanfiction-update.service';
import { FanfictionSchedulerService } from './fanfiction-scheduler.service';
import { FanfictionActivityService } from './fanfiction-activity.service';
import { FanfictionRollbackService } from './fanfiction-rollback.service';
import { FanfictionRecoveryService } from './fanfiction-recovery.service';
import { FanfictionDiscoveryService } from './fanfiction-discovery.service';
import { FanfictionAdoptionService } from './fanfiction-adoption.service';
import { FanfictionDiscoveryController } from './fanfiction-discovery.controller';
import { NotificationModule } from '../notification/notification.module';
import { FanfictionReplacementService } from './fanfiction-replacement.service';
import { FanfictionReplacementController } from './fanfiction-replacement.controller';
import { FanfictionSourceBatchService } from './fanfiction-source-batch.service';
import { FanfictionSourceBatchController } from './fanfiction-source-batch.controller';
import { FanfictionConnectionService } from './fanfiction-connection.service';
import { FanfictionConnectionController } from './fanfiction-connection.controller';

@Module({
  imports: [
    CommonModule,
    TagMatchingModule,
    FanfictionLocationModule,
    BookModule,
    CollectionModule,
    ConfigModule.forFeature(fanficfareConfig),
    ConfigModule.forFeature(storageConfig),
    MetadataModule,
    LibraryModule,
    UserModule,
    AppSettingsModule,
    UploadModule,
    BookDockModule,
    BookRevisionModule,
    NotificationModule,
  ],
  providers: [
    ScribbleDeviceGuard,
    ScribbleService,
    FanfictionConnectionService,
    FanfictionReaderService,
    FanfictionReviewService,
    FanfictionAccessService,

    FanfictionVaultService,
    FanfictionJobService,
    FanfictionWorkerService,
    FanfictionSourceService,
    FanfictionImportService,
    FanfictionUpdateService,
    FanfictionSchedulerService,
    FanfictionActivityService,
    FanfictionRollbackService,
    FanfictionRecoveryService,
    FanfictionDiscoveryService,
    FanfictionAdoptionService,
    FanfictionSourceBatchService,
    FanfictionReplacementService,
  ],
  controllers: [
    ScribbleController,
    FanfictionConnectionController,
    FanfictionReaderController,
    FanfictionController,
    FanfictionLibraryController,
    FanfictionSourceController,
    FanfictionDiscoveryController,
    FanfictionSourceBatchController,
    FanfictionReplacementController,
  ],
})
export class FanfictionModule {}
