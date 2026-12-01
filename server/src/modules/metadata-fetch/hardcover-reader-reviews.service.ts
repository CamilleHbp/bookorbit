import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { StatsCache } from '../../common/cache/stats-cache';
import { ProviderConfigService } from '../metadata-preferences/provider-config.service';
import { HardcoverClient } from './providers/hardcover/hardcover.client';
import { matchHardcoverReviews } from './providers/hardcover/hardcover-reviews';

@Injectable()
export class HardcoverReaderReviewsService {
  private readonly cache = new StatsCache({ ttlMs: 60 * 60 * 1000, maxEntries: 256 });

  constructor(
    private readonly config: ProviderConfigService,
    private readonly client: HardcoverClient,
  ) {}

  async lookup(slug: string | null, isbn: string | null) {
    if (!slug && !isbn) return [];
    const { hardcover } = await this.config.getConfig();
    if (!hardcover.enabled || !hardcover.apiKey) return [];
    return this.cache.get('reader-reviews', JSON.stringify([slug, isbn]), async () => {
      const books = await this.client.readPublicReviews(slug, isbn, hardcover.apiKey);
      if (!books) throw new ServiceUnavailableException('Reviews could not be loaded');
      return matchHardcoverReviews(books, slug, isbn);
    });
  }
}
