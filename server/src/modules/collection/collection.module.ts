import { ReadingOrderController } from './reading-order.controller';
import { ReadingOrderService } from './reading-order.service';
import { EpubModule } from '../reader/epub/epub.module';
import { Module, type OnModuleInit } from '@nestjs/common';

import { BookListingRegistry } from '../book/book-listing.registry';
import { BookModule } from '../book/book.module';
import { LibraryModule } from '../library/library.module';
import { AchievementModule } from '../achievement/achievement.module';
import { CollectionController } from './collection.controller';
import { CollectionRepository } from './collection.repository';
import { CollectionService } from './collection.service';

@Module({
  imports: [EpubModule, BookModule, LibraryModule, AchievementModule],
  controllers: [CollectionController, ReadingOrderController],
  providers: [ReadingOrderService, CollectionService, CollectionRepository],
  exports: [CollectionService, ReadingOrderService],
})
export class CollectionModule implements OnModuleInit {
  constructor(
    private readonly listings: BookListingRegistry,
    private readonly collections: CollectionService,
  ) {}

  onModuleInit(): void {
    this.listings.register('collection', ({ id }, user, query) => this.collections.resolveListing(id, user, query));
  }
}
