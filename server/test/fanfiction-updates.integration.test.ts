import { TagMatchingService } from '../src/modules/tag-matching/tag-matching.service';
import { AudiobookChaptersService } from '../src/modules/audiobook-chapters/audiobook-chapters.service';
import { FanfictionReaderService } from '../src/modules/fanfiction/fanfiction-reader.service';
import { BookService } from '../src/modules/book/book.service';
import { FanfictionReviewService } from '../src/modules/fanfiction/fanfiction-review.service';
import { BookDockManagedUploadService } from '../src/modules/book-dock/book-dock-managed-upload.service';
import { RevisionFileService } from '../src/modules/book-revision/revision-file.service';
import { FanfictionReplacementService } from '../src/modules/fanfiction/fanfiction-replacement.service';
import { BookMetadataLockRepository } from '../src/modules/book-metadata-lock/book-metadata-lock.repository';
import { ConfigService } from '@nestjs/config';
import { BookMetadataLockService } from '../src/modules/book-metadata-lock/book-metadata-lock.service';
import { ComicMetadataRepository } from '../src/modules/metadata/comic-metadata.repository';
import { NarratorService } from '../src/modules/narrator/narrator.service';
import { MetadataScoreService } from '../src/modules/metadata-score/metadata-score.service';
import { MetadataExtractionService } from '../src/modules/metadata/metadata-extraction.service';
import { BookCoverStore } from '../src/modules/book-cover-store/book-cover-store.service';
import { BookEmbedderService } from '../src/modules/embedding/book-embedder.service';
import { MetadataEventsService } from '../src/modules/metadata/metadata-events.service';
import { SeriesIdentityService } from '../src/common/services/series-identity.service';
import { SeriesMembershipService } from '../src/common/services/series-membership.service';
import { SeriesExpectedCountService } from '../src/common/services/series-expected-count.service';
import { MetadataService } from '../src/modules/metadata/metadata.service';
import { ManagedMetadataService } from '../src/modules/metadata/managed-metadata.service';
import { RevisionCoordinationService } from '../src/modules/book-revision/revision-coordination.service';
import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ZipArchive } from 'archiver';
import { Pool, type PoolConfig } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { installPostgresExtensions } from '../src/scripts/postgres-extensions';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FANFICTION_WEBSITE_ACCESS_ERRORS, type FanfictionPreview } from '@bookorbit/types';
import { DB } from '../src/db';
import * as schema from '../src/db/schema';
import { audioToolsConfig, storageConfig } from '../src/config/config';
import { FileLockService } from '../src/common/file-lock.service';
import type { RequestUser } from '../src/common/types/request-user';
import { BookRevisionService } from '../src/modules/book-revision/book-revision.service';
import { EpubManifestService } from '../src/modules/book-revision/epub-manifest.service';
import { KoboFileStateService } from '../src/modules/kobo/kobo-file-state.service';
import { RevisionPublicationService } from '../src/modules/book-revision/revision-publication.service';
import { RevisionCatalogService } from '../src/modules/book-revision/revision-catalog.service';
import { RevisionDownloadService } from '../src/modules/book-revision/revision-download.service';
import { FanfictionUpdateService } from '../src/modules/fanfiction/fanfiction-update.service';
import { FanfictionRollbackService } from '../src/modules/fanfiction/fanfiction-rollback.service';
import { FanfictionRecoveryService } from '../src/modules/fanfiction/fanfiction-recovery.service';
import { RevisionInterruptionService } from '../src/modules/book-revision/revision-interruption.service';
import { RevisionRetentionService } from '../src/modules/book-revision/revision-retention.service';
import { ManagedTagService } from '../src/modules/metadata/managed-tag.service';
import { FanfictionSourceService } from '../src/modules/fanfiction/fanfiction-source.service';
import { FanfictionJobService } from '../src/modules/fanfiction/fanfiction-job.service';
import { FanfictionAccessService } from '../src/modules/fanfiction/fanfiction-access.service';
import { FanficfareRuntimeService } from '../src/modules/fanfiction/fanficfare-runtime.service';
import { LibraryService } from '../src/modules/library/library.service';
import { AppSettingsService } from '../src/modules/app-settings/app-settings.service';
import { UploadValidatorService } from '../src/modules/upload/upload-validator.service';
import { FanfictionActivityService } from '../src/modules/fanfiction/fanfiction-activity.service';
import { recordFanfictionActivity } from '../src/modules/fanfiction/fanfiction-activity';
import { NotificationService } from '../src/modules/notification/notification.service';
import { NotificationRepository } from '../src/modules/notification/notification.repository';
import { NotificationGateway } from '../src/modules/notification/notification.gateway';
import { UserService } from '../src/modules/user/user.service';

const configPath = process.env.REVISION_TEST_DB_CONFIG;
describe.skipIf(!configPath)('managed story updates with durable revisions', () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let module: TestingModule;
  let updates: FanfictionUpdateService;
  let sources: FanfictionSourceService;
  let jobs: FanfictionJobService;
  let revisions: BookRevisionService;
  let directory: string;
  let target: string;
  let output: string;
  let libraryId: number;
  let fileId: number;
  let source: typeof schema.fanfictionSources.$inferSelect;
  let user: RequestUser;
  const storage = { appDataPath: '', bookDockPath: '' };
  const document = { configuration: '', cookies: [] };
  const authorize = vi.fn(() => Promise.resolve());
  const preview: FanfictionPreview = {
    canonicalUrl: 'https://example.org/story/1',
    site: 'example.org',
    title: 'Story',
    authors: ['Writer'],
    chapterCount: 2,
    wordCount: 123456,
    description: '',
    status: 'In-Progress',
    tags: ['Source tag'],
  };
  const runtime = {
    validateUpdate: vi.fn<FanficfareRuntimeService['validateUpdate']>().mockResolvedValue(undefined),
    recognize: vi.fn((urls: string[]) => Promise.resolve(urls.map((canonicalUrl) => ({ recognized: true, canonicalUrl })))),
    update: vi.fn(
      async <T>(
        _operation: string,
        _url: string,
        _document: unknown,
        prepare: (path: string) => Promise<void>,
        consume: (path: string, preview: FanfictionPreview) => Promise<T>,
      ) => {
        const snapshot = join(directory, `snapshot-${randomUUID()}.epub`);
        await prepare(snapshot);
        expect(await readFile(snapshot)).toEqual(await readFile(target));
        return consume(output, preview);
      },
    ),
  };
  async function epub(path: string, text: string, sourceUrl = '') {
    await new Promise<void>((resolve, reject) => {
      const stream = createWriteStream(path);
      const zip = new ZipArchive({ zlib: { level: 6 } });
      stream.on('close', resolve).on('error', reject);
      zip.on('error', reject);
      zip.pipe(stream);
      zip.append('application/epub+zip', { name: 'mimetype', store: true });
      zip.append('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>', { name: 'META-INF/container.xml' });
      zip.append(
        `<package><metadata><title>Story</title>${sourceUrl ? `<source>${sourceUrl}</source>` : ''}</metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`,
        { name: 'book.opf' },
      );
      zip.append(`<html><body><p>${text}</p></body></html>`, { name: 'c.xhtml' });
      void zip.finalize();
    });
  }
  beforeAll(async () => {
    const config = JSON.parse(await readFile(configPath!, 'utf8')) as PoolConfig;
    if (
      !/^bookorbit_revision_validation(?:_[a-z0-9]+)?$/.test(String(config.database)) &&
      !/^bookorbit_ux_(fresh|upgrade)_20260910$/.test(config.database ?? '') &&
      !/^bookorbit_metadata_review_[a-z0-9]+$/.test(config.database ?? '') &&
      !/^bookorbit_tagmatch_test_[0-9]+$/.test(config.database ?? '')
    )
      throw new Error('Isolated validation database required');
    pool = new Pool(config);
    await installPostgresExtensions(pool);
    db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: join(import.meta.dirname, '../src/db/migrations') });
    const [created] = await db
      .insert(schema.users)
      .values({ username: `update-test-${randomUUID()}`, name: 'Update test', passwordHash: 'not-a-login-hash' })
      .returning();
    user = { ...created, permissions: [], contentFilters: {} } as RequestUser;
    module = await Test.createTestingModule({
      providers: [
        FanfictionReviewService,
        FanfictionUpdateService,
        FanfictionReplacementService,
        BookDockManagedUploadService,
        RevisionFileService,
        FanfictionRollbackService,
        FanfictionRecoveryService,
        TagMatchingService,
        RevisionInterruptionService,
        RevisionRetentionService,
        FanfictionSourceService,
        FanfictionReaderService,
        { provide: BookService, useValue: {} },
        ManagedTagService,
        ManagedMetadataService,
        BookMetadataLockService,
        BookMetadataLockRepository,
        MetadataService,
        ...[
          BookCoverStore,
          AudiobookChaptersService,
          BookEmbedderService,
          MetadataEventsService,
          SeriesIdentityService,
          SeriesMembershipService,
          SeriesExpectedCountService,
        ].map((provide) => ({ provide, useValue: {} })),
        { provide: ConfigService, useValue: { get: () => '/unused-managed-metadata-test' } },
        { provide: MetadataExtractionService, useValue: { supports: () => false } },
        ...[MetadataScoreService, NarratorService, ComicMetadataRepository].map((provide) => ({ provide, useValue: {} })),
        FanfictionJobService,
        FanfictionActivityService,
        NotificationService,
        NotificationRepository,
        BookRevisionService,
        RevisionCoordinationService,
        EpubManifestService,
        RevisionPublicationService,
        KoboFileStateService,
        RevisionCatalogService,
        RevisionDownloadService,
        FileLockService,
        { provide: DB, useValue: db },
        { provide: storageConfig.KEY, useValue: storage },
        { provide: audioToolsConfig.KEY, useValue: audioToolsConfig() },
        { provide: FanfictionAccessService, useValue: { administer: () => Promise.resolve(), defaultUpdatePolicy: () => Promise.resolve('review') } },
        { provide: FanficfareRuntimeService, useValue: runtime },
        { provide: UserService, useValue: { findByIdWithPermissions: () => Promise.resolve(user) } },
        { provide: NotificationGateway, useValue: { emitNew: vi.fn() } },
        {
          provide: LibraryService,
          useValue: {
            importDestination: async (id: number) => ({
              library: { ...(await db.select().from(schema.libraries).where(eq(schema.libraries.id, id)))[0], fileNamingPattern: '{title}' },
            }),
          },
        },
        { provide: AppSettingsService, useValue: { isCrossPlatformPathSanitizationEnabled: () => Promise.resolve(true) } },
        { provide: UploadValidatorService, useValue: { sanitizeFilename: (name: string) => name } },
      ],
    }).compile();
    updates = module.get(FanfictionUpdateService);
    sources = module.get(FanfictionSourceService);
    jobs = module.get(FanfictionJobService);
    revisions = module.get(BookRevisionService);
  }, 180_000);
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'bookorbit-story-update-'));
    storage.appDataPath = directory;
    storage.bookDockPath = join(directory, 'dock');
    target = join(directory, 'story.epub');
    output = join(directory, 'output.epub');
    await epub(target, 'Original passage');
    await epub(output, 'Original passage and an appended chapter');
    const [library] = await db
      .insert(schema.libraries)
      .values({ name: `update-test-${randomUUID()}` })
      .returning();
    libraryId = library.id;
    const [folder] = await db.insert(schema.libraryFolders).values({ libraryId, path: directory }).returning();
    const [book] = await db.insert(schema.books).values({ libraryId, libraryFolderId: folder.id, folderPath: directory }).returning();
    await db.insert(schema.bookMetadata).values({ bookId: book.id, title: 'Original title' });
    const [file] = await db
      .insert(schema.bookFiles)
      .values({ bookId: book.id, libraryFolderId: folder.id, absolutePath: target, ino: 1, format: 'epub' })
      .returning();
    fileId = file.id;
    await revisions.observeFile(fileId, {});
    [source] = await db
      .insert(schema.fanfictionSources)
      .values({
        libraryId,
        createdBy: user.id,
        maintainerUserId: user.id,
        updatePolicy: 'review',
        folderId: folder.id,
        bookId: book.id,
        bookFileId: fileId,
        canonicalUrl: preview.canonicalUrl,
        canonicalKey: createHash('sha256').update(preview.canonicalUrl).digest('hex'),
        site: preview.site,
        title: preview.title,
        state: 'active',
        chapterCount: 1,
        importOperationId: randomUUID(),
        relativePath: 'story.epub',
        nextCheckAt: sql`now() - interval '1 minute'`,
      })
      .returning();
    await db.transaction((tx) =>
      module.get(ManagedMetadataService).apply(tx, source.bookId!, { key: `fanfiction:${source.id}`, libraryId }, preview),
    );
  }, 30_000);
  afterEach(async () => {
    vi.restoreAllMocks();
    runtime.update.mockClear();
    runtime.validateUpdate.mockReset().mockResolvedValue(undefined);
    authorize.mockClear();
    const artifacts = await db.select().from(schema.bookDockManagedUploads).where(eq(schema.bookDockManagedUploads.userId, user.id)).limit(128);
    for (const artifact of artifacts) await module.get(BookDockManagedUploadService).discard(artifact.id, user.id, artifact.ownerKey ?? undefined);
    await db.delete(schema.libraries).where(eq(schema.libraries.id, libraryId));
    await db.delete(schema.notifications).where(eq(schema.notifications.userId, user.id));
    await rm(directory, { recursive: true, force: true });
  });
  afterAll(async () => {
    await module?.close();
    if (user) await db.delete(schema.users).where(eq(schema.users.id, user.id));
    await pool?.end();
  }, 30_000);
  async function claim(kind: 'update' | 'refresh' = 'update') {
    await sources.check(libraryId, source.id, kind, randomUUID(), user);
    return (await jobs.claim())!;
  }
  const run = (job: NonNullable<Awaited<ReturnType<typeof jobs.claim>>>) => updates.run(job, document, authorize, new AbortController().signal);
  async function uploadReplacement(idempotencyKey = randomUUID()) {
    const current = await module.get(RevisionCatalogService).current(fileId, libraryId);
    return module.get(FanfictionReplacementService).upload(
      libraryId,
      source.id,
      {
        idempotencyKey,
        expectedRevisionId: current.id,
      },
      'replacement.epub',
      createReadStream(output),
      user,
    );
  }
  const runReplacement = (job: NonNullable<Awaited<ReturnType<typeof jobs.claim>>>) =>
    module.get(FanfictionReplacementService).run(job, authorize, new AbortController().signal);
  async function chapterEpub(path: string, texts: string[]) {
    await new Promise<void>((resolve, reject) => {
      const stream = createWriteStream(path);
      const zip = new ZipArchive({ zlib: { level: 6 } });
      stream.on('close', resolve).on('error', reject);
      zip.on('error', reject);
      zip.pipe(stream);
      zip.append('application/epub+zip', { name: 'mimetype', store: true });
      zip.append('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>', { name: 'META-INF/container.xml' });
      zip.append(
        `<package><metadata><title>Story</title></metadata><manifest>${texts.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${texts.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`,
        { name: 'book.opf' },
      );
      texts.forEach((text, i) =>
        zip.append(`<html><head><meta name="chapterurl" content="https://example.org/chapters/${i}"/></head><body><p>${text}</p></body></html>`, {
          name: `c${i}.xhtml`,
        }),
      );
      void zip.finalize();
    });
  }
  it('finishes approved updates before older downloads within the due batch', async () => {
    const [rulebook] = await db
      .insert(schema.tagRulebooks)
      .values({ userId: user.id, version: 2 })
      .onConflictDoUpdate({ target: schema.tagRulebooks.userId, set: { version: 2 } })
      .returning();
    await db.insert(schema.libraryTagRulebooks).values({ libraryId, rulebookId: rulebook.id });
    const readyResult = {
      preview: { ...preview, labelMappingVersion: 2 },
      preparedUpdate: {
        noChange: true,
        previousState: 'active' as const,
        values: { title: preview.title, description: '', authors: preview.authors, tags: [], genres: [] },
        fields: [],
        fingerprint: 'queue-test',
        approved: true,
      },
      contentReview: { approved: true, previousState: 'active' as const },
    };
    const insert = async (kind: 'preview' | 'update' | 'rollback', result: typeof readyResult | null, minutesAgo: number, site = preview.site) => {
      const [job] = await db
        .insert(schema.fanfictionJobs)
        .values({
          libraryId,
          userId: user.id,
          tokenVersion: user.tokenVersion,
          idempotencyKey: randomUUID(),
          kind,
          state: 'queued',
          url: preview.canonicalUrl,
          site,
          result,
          runAfter: new Date(Date.now() - minutesAgo * 60_000),
        })
        .returning();
      return job;
    };
    const download = await insert('preview', null, 10);
    const awaitingReview = await insert('update', { ...readyResult, contentReview: { ...readyResult.contentReview, approved: false } }, 9);
    await insert('update', { ...readyResult, preview: { ...preview, labelMappingVersion: 1 } }, 8);
    const ready = await insert('update', readyResult, 1);
    const future = await insert('update', readyResult, -10, 'future.example.org');
    const checkpointed = await insert('update', null, 2);
    await db
      .update(schema.fanfictionJobs)
      .set({ result: { progress: { stage: 'downloading', totalChapters: 10, completedChapters: 4 } } })
      .where(eq(schema.fanfictionJobs.id, checkpointed.id));
    const restore = await insert('rollback', null, 0);
    expect((await jobs.claim())?.id).toBe(restore.id);
    await db
      .update(schema.fanfictionJobs)
      .set({ state: 'succeeded', leaseOwner: null, leaseExpiresAt: null })
      .where(eq(schema.fanfictionJobs.id, restore.id));
    expect((await jobs.claim())?.id).toBe(ready.id);
    // Ready updates retain both the website exclusion and the two-worker limit.
    expect(await jobs.claim()).toBeNull();
    const otherSite = await insert('preview', null, 5, 'other.example.org');
    expect((await jobs.claim())?.id).toBe(otherSite.id);
    expect(await jobs.claim()).toBeNull();
    await db
      .update(schema.fanfictionJobs)
      .set({ state: 'succeeded', leaseOwner: null, leaseExpiresAt: null })
      .where(eq(schema.fanfictionJobs.id, ready.id));
    expect((await jobs.claim())?.id).toBe(checkpointed.id);
    await db
      .update(schema.fanfictionJobs)
      .set({ state: 'succeeded', leaseOwner: null, leaseExpiresAt: null })
      .where(eq(schema.fanfictionJobs.id, checkpointed.id));
    expect((await jobs.claim())?.id).toBe(download.id);
    expect((await db.select().from(schema.fanfictionJobs).where(eq(schema.fanfictionJobs.id, awaitingReview.id)))[0].state).toBe('queued');
    expect((await db.select().from(schema.fanfictionJobs).where(eq(schema.fanfictionJobs.id, future.id)))[0].state).toBe('queued');
  }, 60_000);
  it('resolves a failed pre-preview import with the saved story without repeating website access', async () => {
    const original = await readFile(target);
    const originalSource = await sources.get(libraryId, source.id, user);
    const [attempt] = await db
      .insert(schema.fanfictionJobs)
      .values({
        libraryId,
        userId: user.id,
        tokenVersion: user.tokenVersion,
        idempotencyKey: randomUUID(),
        kind: 'import',
        state: 'configuration_blocked',
        url: source.canonicalUrl,
        site: source.site,
        errorCode: 'access_denied',
        result: { progress: { stage: 'metadata' } },
      })
      .returning();
    await expect(jobs.retry(libraryId, attempt.id, { ...user, id: user.id + 1, isSuperuser: true })).rejects.toBeInstanceOf(ForbiddenException);
    const resolved = await jobs.retry(libraryId, attempt.id, user);
    expect(resolved).toMatchObject({
      state: 'succeeded',
      errorCode: null,
      result: { sourceId: source.id, bookId: source.bookId, bookFileId: fileId, existingStory: { id: source.id, bookId: source.bookId } },
    });
    expect((await db.select().from(schema.fanfictionJobs).where(eq(schema.fanfictionJobs.id, attempt.id)))[0].sourceId).toBe(source.id);
    expect((await jobs.retry(libraryId, attempt.id, user)).id).toBe(attempt.id);
    expect(await jobs.claim()).toBeNull();
    expect(await sources.get(libraryId, source.id, user)).toEqual(originalSource);
    expect(await readFile(target)).toEqual(original);
    const importReview = {
      approved: true,
      preview,
      values: { title: preview.title, description: '', authors: preview.authors, tags: [], genres: [] },
    };
    const [approvedAttempt] = await db
      .insert(schema.fanfictionJobs)
      .values({
        ...attempt,
        id: randomUUID(),
        idempotencyKey: randomUUID(),
        state: 'failed',
        sourceId: source.id,
        result: { importReview },
      })
      .returning();
    const recovered = await jobs.retry(libraryId, approvedAttempt.id, user);
    expect(recovered).toMatchObject({ state: 'succeeded', result: { bookId: source.bookId, importReview } });
    // An unmatched URL still follows the normal retry path.
    const [unmatched] = await db
      .insert(schema.fanfictionJobs)
      .values({
        ...attempt,
        id: randomUUID(),
        idempotencyKey: randomUUID(),
        url: 'https://example.org/story/another',
      })
      .returning();
    expect((await jobs.retry(libraryId, unmatched.id, user)).state).toBe('queued');
  }, 60_000);
  it('pauses a running update, fences its worker and promotes it ahead of other eligible work on resume', async () => {
    const job = await claim();
    const progress = { stage: 'downloading' as const, completedChapters: 20, totalChapters: 50 };
    await db.update(schema.fanfictionJobs).set({ result: { progress } }).where(eq(schema.fanfictionJobs.id, job.id));
    await jobs.controlQueue(libraryId, job.id, user, 'pause');
    expect(await jobs.renew(job)).toBe(false);
    await jobs.finish(job, 'failed', null, 'runtime_unavailable');
    const [second] = await db
      .insert(schema.fanfictionJobs)
      .values({
        libraryId,
        userId: user.id,
        tokenVersion: user.tokenVersion,
        idempotencyKey: randomUUID(),
        kind: 'update',
        url: preview.canonicalUrl + '/other',
        site: preview.site,
      })
      .returning();
    const claimedSecond = (await jobs.claim())!;
    expect(claimedSecond.id).toBe(second.id);
    await jobs.controlQueue(libraryId, second.id, user, 'pause');
    await jobs.finish(claimedSecond, 'failed', null, 'runtime_unavailable');
    await jobs.controlQueue(libraryId, second.id, user, 'resume');
    await jobs.controlQueue(libraryId, job.id, user, 'resume');
    await jobs.controlQueue(libraryId, job.id, user, 'prioritize');
    expect(await jobs.claim()).toMatchObject({ id: job.id, result: { progress } });
  }, 60_000);

  it('persists each chapter choice and can apply the final choice to the remaining conflicts', async () => {
    const job = await claim();
    const chapters = ['a', 'b', 'c'].map((k) => ({
      key: k.repeat(64),
      title: k,
      sourceUrl: preview.canonicalUrl,
      savedHref: k,
      websiteHref: k,
      savedLength: 3,
      websiteLength: 2,
    }));
    await jobs.finish(job, 'review_required', { contentReview: { approved: false, previousState: 'active', chapters } }, 'content_review_required');
    await expect(jobs.reviewContent(libraryId, job.id, 'apply', user)).rejects.toThrow();
    const partial = await jobs.reviewContent(libraryId, job.id, 'apply', user, { action: 'apply', chapterKey: chapters[0].key, choice: 'saved' });
    expect(partial.state).toBe('review_required');
    await expect(
      jobs.reviewContent(libraryId, job.id, 'apply', user, { action: 'apply', chapterKey: chapters[0].key, choice: 'website' }),
    ).rejects.toThrow();
    const done = await jobs.reviewContent(libraryId, job.id, 'apply', user, {
      action: 'apply',
      chapterKey: chapters[1].key,
      choice: 'website',
      remaining: true,
    });
    expect(done.state).toBe('queued');
    expect(done.result?.contentReview?.chapters?.map((c) => c.decision)).toEqual(['saved', 'website', 'website']);
  }, 60_000);

  it('continues a CPU slice with current persisted progress and review choices without failure backoff', async () => {
    const original = await readFile(target);
    const job = await claim();
    const progress = { stage: 'downloading' as const, totalChapters: 20, completedChapters: 12, reusedChapters: 8 };
    await db
      .update(schema.fanfictionJobs)
      .set({ attempts: 8, errorCode: 'runtime_unavailable', result: { progress, chapterRestartId: job.id } })
      .where(eq(schema.fanfictionJobs.id, job.id));
    expect(await jobs.yieldBatch(job)).toBe(true);
    const next = await jobs.get(libraryId, job.id, user);
    expect(next).toMatchObject({ state: 'queued', attempts: 0, errorCode: null, result: { progress, chapterRestartId: job.id } });
    const [row] = await db.select().from(schema.fanfictionJobs).where(eq(schema.fanfictionJobs.id, job.id));
    expect(row.leaseOwner).toBeNull();
    expect(row.leaseExpiresAt).toBeNull();
    expect(row.runAfter.getTime() - Date.now()).toBeLessThan(2000);
    await expect(jobs.yieldBatch(job)).rejects.toThrow();
    expect(await readFile(target)).toEqual(original);
  }, 60_000);
  it('restarts an outdated unpublished review using current settings and an idempotent job identity', async () => {
    const original = await readFile(target);
    const job = await claim();
    await jobs.finish(job, 'review_required', null, 'review_required');
    await db
      .update(schema.fanfictionSources)
      .set({ version: source.version + 1, updatesEnabled: false })
      .where(eq(schema.fanfictionSources.id, source.id));
    const fresh = await jobs.retry(libraryId, job.id, user);
    expect(fresh.id).not.toBe(job.id);
    expect(fresh.state).toBe('queued');
    expect((await jobs.retry(libraryId, job.id, user)).id).toBe(fresh.id);
    const claimed = (await jobs.claim())!;
    expect(claimed.sourceVersion).toBe(source.version + 1);
    expect(await sources.get(libraryId, source.id, user)).toMatchObject({ state: 'paused', attentionCode: null, tracking: { enabled: false } });
    expect(await readFile(target)).toEqual(original);
  }, 60_000);
  it('preserves staged bytes instead of restarting an outdated review', async () => {
    const original = await readFile(target);
    const [custom] = await db
      .insert(schema.tags)
      .values({ name: `custom-${randomUUID()}` })
      .returning();
    await db.insert(schema.bookTags).values({ bookId: source.bookId!, tagId: custom.id });
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) =>
      consume(output, { ...preview, tags: ['Changed source tag'] }),
    );
    const job = await claim();
    const result = await run(job);
    expect(result?.metadataReview?.beforeUpdate).toBe(true);
    await jobs.finish(job, 'review_required', result, 'metadata_review_required');
    await db
      .update(schema.fanfictionSources)
      .set({ version: source.version + 1 })
      .where(eq(schema.fanfictionSources.id, source.id));
    await expect(jobs.retry(libraryId, job.id, user)).rejects.toThrow('Review');
    expect((await jobs.get(libraryId, job.id, user)).state).toBe('review_required');
    expect(await readFile(target)).toEqual(original);
    await db.update(schema.fanfictionJobs).set({ result: null, errorCode: 'review_required' }).where(eq(schema.fanfictionJobs.id, job.id));
    await db
      .update(schema.fanfictionSources)
      .set({ metadataReviewPending: false, attentionCode: 'review_required' })
      .where(eq(schema.fanfictionSources.id, source.id));
    await expect(jobs.retry(libraryId, job.id, user)).rejects.toThrow('Source settings changed');
    expect(await readFile(target)).toEqual(original);
  }, 60_000);
  it('keeps metadata reviews waiting for chapter completion out of the metadata-only queue', async () => {
    await db.update(schema.fanfictionSources).set({ metadataReviewPending: true }).where(eq(schema.fanfictionSources.id, source.id));
    expect((await sources.list(libraryId, { reviewScope: 'pending', limit: 25 }, user)).items.map((item) => item.id)).toContain(source.id);
    const queued = await sources.check(libraryId, source.id, 'update', randomUUID(), user);
    expect((await sources.list(libraryId, { reviewScope: 'pending', limit: 25 }, user)).items).toEqual([]);
    await jobs.claim();
    expect((await sources.list(libraryId, { reviewScope: 'pending', limit: 25 }, user)).items).toEqual([]);
    await db.update(schema.fanfictionJobs).set({ state: 'review_required' }).where(eq(schema.fanfictionJobs.id, queued.id));
    await db.update(schema.fanfictionSources).set({ attentionCode: 'content_review_required' }).where(eq(schema.fanfictionSources.id, source.id));
    expect((await sources.list(libraryId, { reviewScope: 'pending', limit: 25 }, user)).items).toEqual([]);
    expect((await sources.list(libraryId, { reviewScope: 'attention', limit: 25 }, user)).items.map((item) => item.id)).toContain(source.id);
    await db.update(schema.fanfictionJobs).set({ state: 'succeeded' }).where(eq(schema.fanfictionJobs.id, queued.id));
    await db.update(schema.fanfictionSources).set({ attentionCode: 'metadata_review_required' }).where(eq(schema.fanfictionSources.id, source.id));
    expect((await sources.list(libraryId, { reviewScope: 'pending', limit: 25 }, user)).items.map((item) => item.id)).toContain(source.id);
  }, 60_000);
  it('publishes verified new chapters while keeping a custom title, personal tags and independent metadata review', async () => {
    await chapterEpub(target, ['Original chapter']);
    await chapterEpub(output, ['Original chapter', 'New chapter']);
    await revisions.observeFile(fileId, {});
    await db
      .update(schema.fanfictionSources)
      .set({ updatePolicy: 'safe', tagPolicy: 'automatic', updatesEnabled: true })
      .where(eq(schema.fanfictionSources.id, source.id));
    await db.insert(schema.fanfictionJobs).values({
      libraryId,
      userId: user.id,
      tokenVersion: user.tokenVersion,
      kind: 'update',
      state: 'succeeded',
      sourceId: source.id,
      url: preview.canonicalUrl,
      site: preview.site,
      idempotencyKey: randomUUID(),
      result: { bookId: source.bookId!, preview },
    });
    await db.update(schema.bookMetadata).set({ title: 'My title' }).where(eq(schema.bookMetadata.bookId, source.bookId!));
    const [personal] = await db
      .insert(schema.tags)
      .values({ name: `personal-${randomUUID()}` })
      .returning();
    await db.insert(schema.bookTags).values({ bookId: source.bookId!, tagId: personal.id });
    const incoming = { ...preview, title: 'Website title changed', tags: ['Source tag', 'New website tag'] };
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, prepare, consume) => {
      await prepare(join(directory, 'safe-input.epub'));
      return consume(output, incoming);
    });
    const job = await claim();
    const result = await run(job);
    expect(result?.changes?.safety).toBe('append_only');
    expect(result?.metadataReview?.beforeUpdate).toBe(false);
    await jobs.finish(job, 'succeeded', result);
    expect(await readFile(target)).toEqual(await readFile(output));
    expect((await db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, source.bookId!)))[0].title).toBe('My title');
    const tags = await db
      .select({ name: schema.tags.name })
      .from(schema.bookTags)
      .innerJoin(schema.tags, eq(schema.tags.id, schema.bookTags.tagId))
      .where(eq(schema.bookTags.bookId, source.bookId!));
    expect(tags.map((tag) => tag.name)).toContain(personal.name);
    expect(tags.map((tag) => tag.name)).toContain('New website tag');
    expect(await sources.get(libraryId, source.id, user)).toMatchObject({
      state: 'active',
      metadataReviewPending: true,
      tracking: { enabled: true },
    });
    const pending = (await sources.metadataReview(libraryId, source.id, user))!;
    expect(pending.review.fields).toContain('title');
    await sources.resolveMetadata(
      libraryId,
      source.id,
      {
        jobId: pending.jobId,
        fingerprint: pending.review.fingerprint,
        keepAll: true,
        title: 'keep',
        description: 'keep',
        authors: 'keep',
        tags: 'keep',
      },
      user,
    );
    expect(await sources.metadataReview(libraryId, source.id, user)).toBeNull();
  }, 180000);
  it('publishes identifiable rewritten chapters automatically without removals or reordering', async () => {
    await chapterEpub(target, ['Original chapter']);
    await chapterEpub(output, ['Rewritten chapter', 'New chapter']);
    await revisions.observeFile(fileId, {});
    await db.update(schema.fanfictionSources).set({ updatePolicy: 'safe', updatesEnabled: true }).where(eq(schema.fanfictionSources.id, source.id));
    const job = await claim();
    const result = await run(job);
    expect(result?.contentReview).toBeUndefined();
    expect(result?.changes).toMatchObject({ safety: 'content_only', changed: 1, removed: 0, reordered: false });
    await jobs.finish(job, 'succeeded', result);
    expect(await readFile(target)).toEqual(await readFile(output));
    expect(runtime.update).toHaveBeenCalledTimes(1);
  }, 180000);
  it('still stages a removed chapter for explicit review before publishing', async () => {
    await chapterEpub(target, ['Original chapter', 'Chapter to preserve']);
    await chapterEpub(output, ['Rewritten chapter']);
    await revisions.observeFile(fileId, {});
    await db.update(schema.fanfictionSources).set({ updatePolicy: 'safe', updatesEnabled: true }).where(eq(schema.fanfictionSources.id, source.id));
    const original = await readFile(target);
    const job = await claim();
    const result = await run(job);
    expect(result?.contentReview?.approved).toBe(false);
    expect(result?.changes?.removed).toBe(1);
    await jobs.finish(job, 'review_required', result, 'content_review_required');
    expect(await readFile(target)).toEqual(original);
    await expect(jobs.retry(libraryId, job.id, user)).rejects.toThrow('Review');
    await jobs.reviewContent(libraryId, job.id, 'apply', user);
    const approved = (await jobs.claim())!;
    const installed = await run(approved);
    await jobs.finish(approved, 'succeeded', installed);
    expect(await readFile(target)).toEqual(await readFile(output));
    expect(runtime.update).toHaveBeenCalledTimes(1);
  }, 180000);
  it('finds the installed legacy reservation when a renamed URL is submitted', async () => {
    const alias = preview.canonicalUrl + '/new-title';
    runtime.recognize.mockResolvedValueOnce([{ recognized: true, canonicalUrl: alias, identityUrl: preview.canonicalUrl }]);
    await expect(sources.create(libraryId, { url: alias, folderId: source.folderId, idempotencyKey: randomUUID() }, user)).rejects.toMatchObject({
      response: { errorCode: 'story_exists', errorMeta: { id: source.id, bookId: source.bookId } },
    });
  });
  it('uploaded replacement preserves book identity and metadata, retains rollback, and releases staging', async () => {
    await db.update(schema.bookMetadata).set({ title: 'Original title' }).where(eq(schema.bookMetadata.bookId, source.bookId!));
    const original = await readFile(target);
    await epub(output, 'Replacement passage', preview.canonicalUrl);
    const queued = await uploadReplacement();
    const claimed = (await jobs.claim())!;
    expect(claimed.id).toBe(queued.id);
    const result = await runReplacement(claimed);
    expect(result).toMatchObject({ bookFileId: fileId, sourceId: source.id, noChange: false });
    expect(await readFile(target)).toEqual(await readFile(output));
    expect((await db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, source.bookId!)))[0].title).toBe('Original title');
    expect((await db.select().from(schema.fanfictionSources).where(eq(schema.fanfictionSources.id, source.id)))[0]).toMatchObject({
      state: 'paused',
      bookFileId: fileId,
      bookId: source.bookId,
      nextCheckAt: null,
    });
    const history = await db.select().from(schema.bookFileRevisions).where(eq(schema.bookFileRevisions.bookFileId, fileId));
    expect(history).toHaveLength(2);
    expect(await readFile(history.find((row) => row.storagePath)!.storagePath!)).toEqual(original);
    expect(await db.select().from(schema.bookDockManagedUploads).where(eq(schema.bookDockManagedUploads.userId, user.id))).toHaveLength(0);
    expect(runtime.update).not.toHaveBeenCalled();
  }, 60_000);
  it('uploaded replacement deduplicates requests without leaking a second staged EPUB', async () => {
    await epub(output, 'Replacement passage', preview.canonicalUrl);
    const key = randomUUID();
    const first = await uploadReplacement(key);
    expect((await uploadReplacement(key)).id).toBe(first.id);
    expect(await db.select().from(schema.bookDockManagedUploads).where(eq(schema.bookDockManagedUploads.userId, user.id))).toHaveLength(1);
    await epub(output, 'Different uploaded bytes', preview.canonicalUrl);
    await expect(uploadReplacement(key)).rejects.toBeInstanceOf(ConflictException);
    expect(await db.select().from(schema.bookDockManagedUploads).where(eq(schema.bookDockManagedUploads.userId, user.id))).toHaveLength(1);
  }, 60_000);
  it('uploaded replacement rejects a different story before touching installed bytes', async () => {
    const original = await readFile(target);
    await epub(output, 'Different story', 'https://example.org/story/2');
    await uploadReplacement();
    const claimed = (await jobs.claim())!;
    await expect(runReplacement(claimed)).rejects.toMatchObject({ response: { errorCode: 'replacement_identity_mismatch' } });
    expect(await readFile(target)).toEqual(original);
    const saved = await jobs.get(libraryId, claimed.id, user);
    expect(saved.result?.replacement?.identityMatches).toBe(false);
  }, 60_000);
  it('uploaded replacement binds chapter reduction approval to the exact upload and installed revision', async () => {
    await db.update(schema.fanfictionSources).set({ chapterCount: 2 }).where(eq(schema.fanfictionSources.id, source.id));
    await epub(output, 'Reduced story', preview.canonicalUrl);
    await uploadReplacement();
    const claimed = (await jobs.claim())!;
    await expect(runReplacement(claimed)).rejects.toMatchObject({ response: { errorCode: 'replacement_chapter_reduction' } });
    await jobs.finish(claimed, 'review_required', null, 'replacement_chapter_reduction');
    const review = (await jobs.get(libraryId, claimed.id, user)).result!.replacement!;
    await expect(jobs.approveReplacement(libraryId, claimed.id, 'b'.repeat(64), review.expectedRevisionId, user)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await jobs.approveReplacement(libraryId, claimed.id, review.sha256, review.expectedRevisionId, user);
    const retry = (await jobs.claim())!;
    expect(retry.replacementReductionApproved).toBe(true);
    await runReplacement(retry);
    expect(await readFile(target)).toEqual(await readFile(output));
  }, 60_000);
  it('uploaded replacement recovers publication after losing source completion without replaying publication', async () => {
    await epub(output, 'Recovery passage', preview.canonicalUrl);
    await uploadReplacement();
    const claimed = (await jobs.claim())!;
    const completion = vi.spyOn(sources, 'completeUpdate').mockRejectedValueOnce(new ConflictException('Interrupted after publication'));
    await expect(runReplacement(claimed)).rejects.toThrow('Interrupted after publication');
    expect(await readFile(target)).toEqual(await readFile(output));
    await jobs.finish(claimed, 'queued');
    await db
      .update(schema.fanfictionJobs)
      .set({ runAfter: sql`now()` })
      .where(eq(schema.fanfictionJobs.id, claimed.id));
    const retry = (await jobs.claim())!;
    const result = await runReplacement(retry);
    expect(result?.revisionId).toBeTruthy();
    expect(completion).toHaveBeenCalledTimes(2);
    expect(await db.select().from(schema.bookFileRevisions).where(eq(schema.bookFileRevisions.bookFileId, fileId))).toHaveLength(2);
    expect(await db.select().from(schema.bookDockManagedUploads).where(eq(schema.bookDockManagedUploads.userId, user.id))).toHaveLength(0);
  }, 60_000);
  it('uploaded replacement preserves installed bytes when execution access is revoked', async () => {
    const original = await readFile(target);
    await epub(output, 'Revoked replacement', preview.canonicalUrl);
    await uploadReplacement();
    const claimed = (await jobs.claim())!;
    authorize.mockRejectedValueOnce(new ForbiddenException('Access revoked'));
    await expect(runReplacement(claimed)).rejects.toBeInstanceOf(ForbiddenException);
    expect(await readFile(target)).toEqual(original);
  }, 60_000);
  it('uploaded replacement rejects malformed EPUBs and removes their durable staging reservation', async () => {
    await writeFile(output, 'not an EPUB');
    await expect(uploadReplacement()).rejects.toThrow();
    expect(await db.select().from(schema.bookDockManagedUploads).where(eq(schema.bookDockManagedUploads.userId, user.id))).toHaveLength(0);
    expect(await db.select().from(schema.bookDockFiles).where(eq(schema.bookDockFiles.uploadedBy, user.id))).toHaveLength(0);
  }, 60_000);
  it('uploaded replacement settles cancelled publication and preserves the uploaded chapter evidence', async () => {
    await epub(output, 'Cancelled completion', preview.canonicalUrl);
    await uploadReplacement();
    const claimed = (await jobs.claim())!;
    vi.spyOn(sources, 'completeUpdate').mockRejectedValueOnce(new ConflictException('Interrupted completion'));
    await expect(runReplacement(claimed)).rejects.toThrow('Interrupted completion');
    await jobs.finish(claimed, 'cancelled');
    await module.get(FanfictionRecoveryService).recover();
    expect((await jobs.get(libraryId, claimed.id, user)).state).toBe('succeeded');
    const [saved] = await db.select().from(schema.fanfictionSources).where(eq(schema.fanfictionSources.id, source.id));
    expect(saved).toMatchObject({ state: 'paused', chapterCount: 1, nextCheckAt: null });
    expect(await readFile(target)).toEqual(await readFile(output));
    await module.get(FanfictionRecoveryService).recover();
    expect(await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.jobId, claimed.id))).toHaveLength(1);
  }, 60_000);
  it('uploaded replacement cleanup isolates damaged directories and continues with other expired uploads', async () => {
    const uploads = module.get(BookDockManagedUploadService);
    const first = await uploads.stage(createReadStream(output), 'story.epub', libraryId, user.id, authorize);
    const second = await uploads.stage(createReadStream(output), 'story.epub', libraryId, user.id, authorize);
    const unexpected = join(storage.bookDockPath, `managed-upload-${first.id}`, 'unexpected');
    await writeFile(unexpected, 'preserve unexpected files');
    await db
      .update(schema.bookDockManagedUploads)
      .set({ expiresAt: sql`now() - interval '1 minute'` })
      .where(eq(schema.bookDockManagedUploads.userId, user.id));
    await uploads.cleanupExpired();
    const remaining = await db.select().from(schema.bookDockManagedUploads).where(eq(schema.bookDockManagedUploads.userId, user.id));
    expect(remaining.map((row) => row.id)).toEqual([first.id]);
    expect(remaining.some((row) => row.id === second.id)).toBe(false);
    expect(await readFile(unexpected, 'utf8')).toBe('preserve unexpected files');
    await rm(unexpected);
  }, 60_000);
  it('keeps the installed revision and never stages an update rejected by EPUBCheck', async () => {
    const original = await readFile(target);
    const catalog = module.get(RevisionCatalogService);
    const current = await catalog.current(fileId, libraryId);
    const job = await claim();
    const signal = new AbortController().signal;
    const invalid = new BadRequestException({ errorCode: 'invalid_epub' });
    runtime.validateUpdate.mockRejectedValueOnce(invalid);

    await expect(updates.run(job, document, authorize, signal)).rejects.toBe(invalid);
    expect(runtime.validateUpdate).toHaveBeenCalledExactlyOnceWith(output, signal);
    expect(await readFile(target)).toEqual(original);
    expect((await catalog.current(fileId, libraryId)).id).toBe(current.id);
    expect(await db.select().from(schema.revisionPublications).where(eq(schema.revisionPublications.ownerKey, job.id))).toHaveLength(0);
  }, 60_000);
  it('updates the existing file, retains rollback bytes, and resumes a lost job completion without fetching twice', async () => {
    const original = await readFile(target);
    const [manual] = await db
      .insert(schema.tags)
      .values({ name: `manual-${randomUUID()}` })
      .returning();
    await db.insert(schema.bookTags).values({ bookId: source.bookId!, tagId: manual.id });
    const job = await claim();
    expect((await jobs.list(libraryId, { sourceId: source.id, activeOnly: 'true', limit: 1 }, user)).items.map((item) => item.id)).toEqual([job.id]);
    expect((await jobs.list(libraryId, { sourceId: randomUUID(), activeOnly: 'true', limit: 1 }, user)).items).toEqual([]);
    const result = await run(job);
    expect(result).toMatchObject({ bookFileId: fileId, sourceId: source.id, noChange: false });
    expect(runtime.validateUpdate).toHaveBeenCalledExactlyOnceWith(output, expect.any(AbortSignal));
    expect(await readFile(target)).toEqual(await readFile(output));
    expect((await db.select().from(schema.bookMetadata).where(eq(schema.bookMetadata.bookId, source.bookId!)))[0].title).toBe(preview.title);
    const history = await db.select().from(schema.bookFileRevisions).where(eq(schema.bookFileRevisions.bookFileId, fileId));
    expect(history).toHaveLength(2);
    expect(await readFile(history.find((r) => r.storagePath)!.storagePath!)).toEqual(original);
    expect(await jobs.finish(job, 'queued')).toBe(true);
    await db
      .update(schema.fanfictionJobs)
      .set({ runAfter: sql`now()` })
      .where(eq(schema.fanfictionJobs.id, job.id));
    const retry = (await jobs.claim())!;
    expect(await run(retry)).toEqual(result);
    expect(runtime.update).toHaveBeenCalledTimes(1);
    const tags = await db
      .select({ name: schema.tags.name, managedOnly: schema.bookTags.managedOnly })
      .from(schema.bookTags)
      .innerJoin(schema.tags, eq(schema.tags.id, schema.bookTags.tagId))
      .where(eq(schema.bookTags.bookId, source.bookId!));
    expect(tags).toEqual(
      expect.arrayContaining([
        { name: manual.name, managedOnly: false },
        { name: 'Source tag', managedOnly: true },
      ]),
    );
    expect(await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.libraryId, libraryId))).toHaveLength(1);
    expect(await jobs.finish(retry, 'succeeded', result)).toBe(true);
    expect(await sources.metadataReview(libraryId, source.id, user)).toBeNull();
  }, 180_000);
  it.each([false, true])(
    'stages metadata and file changes before approval, including metadata-only=%s',
    async (metadataOnly) => {
      if (metadataOnly) await epub(output, 'Original passage');
      const original = await readFile(target);
      const initialRevision = (await module.get(RevisionCatalogService).current(fileId, libraryId)).id;
      const [custom] = await db
        .insert(schema.tags)
        .values({ name: `custom-${randomUUID()}` })
        .returning();
      await db.insert(schema.bookTags).values({ bookId: source.bookId!, tagId: custom.id });
      const incoming = { ...preview, tags: ['New incoming tag'] };
      runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) => consume(output, incoming));
      const cover = vi.spyOn(module.get(MetadataService), 'refreshCoverForBook');
      const job = await claim();
      const result = await run(job);
      expect(result?.metadataReview?.beforeUpdate).toBe(true);
      await jobs.finish(job, 'review_required', result, 'metadata_review_required');
      expect(await readFile(target)).toEqual(original);
      expect((await module.get(RevisionCatalogService).current(fileId, libraryId)).id).toBe(initialRevision);
      expect(cover).not.toHaveBeenCalled();
      await module.get(FanfictionRecoveryService).recover();
      expect(await readFile(target)).toEqual(original);
      const pending = (await sources.metadataReview(libraryId, source.id, user))!;
      expect(pending.review.tags?.custom).toContain(custom.name);
      expect(pending.review.fields).toEqual(['tags']);
      const choices = {
        jobId: job.id,
        fingerprint: pending.review.fingerprint,
        title: 'keep' as const,
        description: 'keep' as const,
        authors: 'keep' as const,
        tags: 'select' as const,
        selectedTags: ['New incoming tag'],
      };
      await module.get(FanfictionReviewService).decide(libraryId, source.id, choices, user, 'later');
      expect((await sources.metadataReview(libraryId, source.id, user))?.review.choices?.selectedTags).toEqual(['New incoming tag']);
      await expect(jobs.retry(libraryId, job.id, user)).rejects.toThrow('Review or discard');
      await expect(sources.metadataReview(libraryId + 100000, source.id, user)).rejects.toThrow();
      await expect(sources.resolveMetadata(libraryId, source.id, { ...choices, fingerprint: 'stale' }, user)).rejects.toThrow('changed');
      await sources.resolveMetadata(libraryId, source.id, choices, user);
      expect(await readFile(target)).toEqual(original);
      const approved = (await jobs.claim())!;
      const installed = await run(approved);
      await jobs.finish(approved, metadataOnly ? 'no_change' : 'succeeded', installed);
      expect(runtime.update).toHaveBeenCalledTimes(1);
      expect(cover).toHaveBeenCalledTimes(1);
      expect(await readFile(target)).toEqual(metadataOnly ? original : await readFile(output));
      const tags = await db
        .select({ name: schema.tags.name })
        .from(schema.bookTags)
        .innerJoin(schema.tags, eq(schema.tags.id, schema.bookTags.tagId))
        .where(eq(schema.bookTags.bookId, source.bookId!));
      expect(tags.map((row) => row.name).sort()).toEqual([custom.name, 'New incoming tag'].sort());
      expect(await sources.metadataReview(libraryId, source.id, user)).toBeNull();
      expect(await sources.get(libraryId, source.id, user)).toMatchObject({ state: 'active', attentionCode: null });
    },
    180_000,
  );

  it.each([false, true])(
    'saves explicit protected field edits and preserves automatic locks, deferred=%s',
    async (deferred) => {
      await chapterEpub(target, ['Original chapter']);
      await chapterEpub(output, ['Original chapter', 'New chapter']);
      await revisions.observeFile(fileId, {});
      if (deferred) await db.update(schema.fanfictionSources).set({ updatePolicy: 'safe' }).where(eq(schema.fanfictionSources.id, source.id));
      const [personal] = await db
        .insert(schema.tags)
        .values({ name: `calibre-${randomUUID()}` })
        .returning();
      const [removed] = await db
        .insert(schema.tags)
        .values({ name: `remove-${randomUUID()}` })
        .returning();
      await db.insert(schema.bookTags).values([personal, removed].map((tag) => ({ bookId: source.bookId!, tagId: tag.id })));
      const incoming = { ...preview, title: 'Website title changed' };
      runtime.update.mockImplementationOnce(async (_operation, _url, _document, prepare, consume) => {
        await prepare(join(directory, 'review-input.epub'));
        return consume(output, incoming);
      });
      const job = await claim();
      const result = await run(job);
      await jobs.finish(job, deferred ? 'succeeded' : 'review_required', result, deferred ? undefined : 'metadata_review_required');
      const pending = (await sources.metadataReview(libraryId, source.id, user))!;
      expect(pending.review.fields).toEqual(['title']);
      expect(pending.review.current.tags).toContain(personal.name);
      const selectedTags = [personal.name, 'Source tag', 'Existing library tag', 'My new tag'];
      const protectedFields = ['title', 'authors', 'description', 'genres', 'tags'];
      const choices = {
        jobId: job.id,
        fingerprint: pending.review.fingerprint,
        title: 'incoming' as const,
        authors: 'edit' as const,
        genres: 'edit' as const,
        description: 'edit' as const,
        tags: 'edit' as const,
        selectedTags,
        values: { ...pending.review.current, description: 'My completed description', authors: ['My author'], genres: ['My genre'] },
      };
      await db.update(schema.bookMetadata).set({ lockedFields: protectedFields }).where(eq(schema.bookMetadata.bookId, source.bookId!));
      await expect(sources.resolveMetadata(libraryId, source.id, choices, user)).rejects.toThrow(/changed|refresh/i);
      const locked = (await sources.metadataReview(libraryId, source.id, user))!;
      await sources.resolveMetadata(libraryId, source.id, { ...choices, fingerprint: locked.review.fingerprint }, user);
      if (!deferred) {
        const approved = (await jobs.claim())!;
        await jobs.finish(approved, 'succeeded', await run(approved));
      }
      const names = async () =>
        (
          await db
            .select({ name: schema.tags.name })
            .from(schema.bookTags)
            .innerJoin(schema.tags, eq(schema.tags.id, schema.bookTags.tagId))
            .where(eq(schema.bookTags.bookId, source.bookId!))
        )
          .map((tag) => tag.name)
          .sort();
      expect(await names()).toEqual([...selectedTags].sort());
      const snapshot = () => db.transaction((tx) => module.get(ManagedMetadataService).snapshot(tx, source.bookId!, libraryId));
      const saved = await snapshot();
      expect(saved.current).toMatchObject({
        title: incoming.title,
        description: 'My completed description',
        authors: ['My author'],
        genres: ['My genre'],
      });
      expect(saved.lockedFields).toEqual([...protectedFields].sort());
      await db.transaction((tx) =>
        module
          .get(ManagedMetadataService)
          .apply(
            tx,
            source.bookId!,
            { key: `fanfiction:${source.id}`, libraryId },
            { ...preview, genres: ['Automatic genre'], tags: ['Automatic tag'] },
          ),
      );
      expect(await snapshot()).toEqual(saved);
      await db.update(schema.bookMetadata).set({ lockedFields: [] }).where(eq(schema.bookMetadata.bookId, source.bookId!));
      await db.transaction((tx) =>
        module.get(ManagedTagService).sync(tx, source.bookId!, { key: `fanfiction:${source.id}`, libraryId }, ['Source tag']),
      );
      expect(await names()).toEqual([...selectedTags].sort());
    },
    180_000,
  );

  it('discards staged updates without changing the file or metadata', async () => {
    const original = await readFile(target);
    const incoming = { ...preview, tags: ['New incoming tag'] };
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) => consume(output, incoming));
    const job = await claim();
    const result = await run(job);
    await jobs.finish(job, 'review_required', result, 'metadata_review_required');
    const pending = (await sources.metadataReview(libraryId, source.id, user))!;
    await module
      .get(FanfictionReviewService)
      .decide(
        libraryId,
        source.id,
        { jobId: job.id, fingerprint: pending.review.fingerprint, title: 'keep', description: 'keep', authors: 'keep', tags: 'keep' },
        user,
        'discard',
      );
    await module.get(FanfictionRecoveryService).recover();
    expect(await readFile(target)).toEqual(original);
    expect((await jobs.get(libraryId, job.id, user)).state).toBe('cancelled');
    expect(await sources.metadataReview(libraryId, source.id, user)).toBeNull();
    expect(await sources.get(libraryId, source.id, user)).toMatchObject({ state: 'active', attentionCode: null });
    const [publication] = await db.select().from(schema.revisionPublications).where(eq(schema.revisionPublications.ownerKey, job.id));
    expect(publication.state).toBe('failed');
  }, 180_000);

  it('resumes a legacy metadata-only review through approval without fetching again', async () => {
    await epub(output, 'Original passage');
    const original = await readFile(target);
    const incoming = { ...preview, tags: ['Reviewed legacy tag'] };
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) => consume(output, incoming));
    const job = await claim();
    const staged = (await run(job))!;
    const legacy = { ...staged, noChange: true, revisionId: (await module.get(RevisionCatalogService).current(fileId, libraryId)).id };
    delete legacy.preparedUpdate;
    delete legacy.metadataReview!.beforeUpdate;
    await jobs.finish(job, 'no_change', legacy, 'metadata_review_required');
    await db
      .update(schema.fanfictionSources)
      .set({ state: 'review_required', attentionCode: 'metadata_review_required' })
      .where(eq(schema.fanfictionSources.id, source.id));
    const pending = (await sources.metadataReview(libraryId, source.id, user))!;
    expect(pending.review.beforeUpdate).toBe(true);
    await sources.resolveMetadata(
      libraryId,
      source.id,
      {
        jobId: job.id,
        fingerprint: pending.review.fingerprint,
        title: 'keep',
        description: 'keep',
        authors: 'keep',
        tags: 'select',
        selectedTags: ['Reviewed legacy tag'],
      },
      user,
    );
    const approved = (await jobs.claim())!;
    const result = await run(approved);
    await jobs.finish(approved, 'no_change', result);
    expect(runtime.update).toHaveBeenCalledTimes(1);
    expect(await readFile(target)).toEqual(original);
    expect(await sources.metadataReview(libraryId, source.id, user)).toBeNull();
    expect(
      (
        await db
          .select({ name: schema.tags.name })
          .from(schema.bookTags)
          .innerJoin(schema.tags, eq(schema.tags.id, schema.bookTags.tagId))
          .where(eq(schema.bookTags.bookId, source.bookId!))
      ).map((tag) => tag.name),
    ).toEqual(['Reviewed legacy tag']);
  }, 180_000);

  it('keeps approval through a rulebook change and matches the downloaded labels at completion', async () => {
    const [rulebook] = await db
      .insert(schema.tagRulebooks)
      .values({ userId: user.id })
      .onConflictDoUpdate({ target: schema.tagRulebooks.userId, set: { version: 1 } })
      .returning();
    await db.insert(schema.libraryTagRulebooks).values({ libraryId, rulebookId: rulebook.id });
    const incoming: FanfictionPreview = {
      ...preview,
      canonicalUrl: 'https://example.org/story/another',
      tags: [],
      labelMappingVersion: 1,
      rawLabels: [{ field: 'tags', value: 'unknown import label' }],
    };
    const key = randomUUID();
    await db.insert(schema.fanfictionJobs).values({
      libraryId,
      userId: user.id,
      tokenVersion: user.tokenVersion,
      kind: 'import',
      state: 'queued',
      url: incoming.canonicalUrl,
      site: incoming.site,
      idempotencyKey: key,
      input: { url: incoming.canonicalUrl, folderId: source.folderId!, idempotencyKey: key },
      result: { importReview: { preview: incoming, values: incoming, approved: true } },
    });
    const job = (await jobs.claim())!;
    const reservation = await sources.reserve(job, incoming, user);
    expect(reservation.owned).toBe(true);
    expect(reservation.source).toMatchObject({ labelMappingVersion: 1, rawLabels: incoming.rawLabels });
    expect(await sources.pendingImport(libraryId, reservation.source.id, user.id)).toBe(job.id);
    expect(await sources.pendingImport(libraryId, reservation.source.id, user.id + 1)).toBeUndefined();
    const reviews = module.get(FanfictionReviewService);
    await expect(reviews.importDecision(libraryId, job.id, { action: 'apply', values: incoming }, user)).resolves.toMatchObject({
      id: job.id,
      state: 'running',
    });
    await expect(reviews.importDecision(libraryId, job.id, { action: 'apply', values: { ...incoming, title: 'Other edit' } }, user)).rejects.toThrow(
      'Refresh',
    );
    await db.update(schema.tagRulebooks).set({ version: 2 }).where(eq(schema.tagRulebooks.id, rulebook.id));
    await sources.recordImportMetadata(job, reservation.source.id, incoming, user);
    await db.delete(schema.fanfictionSources).where(eq(schema.fanfictionSources.id, source.id));
    const completed = await sources.completeImport(job, reservation.source.id, { bookId: source.bookId!, bookFileId: fileId });
    expect(completed).toMatchObject({ state: 'active', labelMappingVersion: 2 });
    const persisted = await jobs.get(libraryId, job.id, user);
    expect(persisted.result?.importReview).toMatchObject({ approved: true, preview: { labelMappingVersion: 1 } });
    const [snapshot] = await db.select().from(schema.tagMatchingSnapshots).where(eq(schema.tagMatchingSnapshots.bookId, source.bookId!));
    expect(snapshot).toMatchObject({ version: 2, labels: incoming.rawLabels });
  }, 60000);

  it('discards stale prepared bytes and asks for a fresh metadata review before publishing', async () => {
    const [rulebook] = await db
      .insert(schema.tagRulebooks)
      .values({ userId: user.id })
      .onConflictDoUpdate({ target: schema.tagRulebooks.userId, set: { version: 1 } })
      .returning();
    await db.insert(schema.libraryTagRulebooks).values({ libraryId, rulebookId: rulebook.id });
    const [oldTag, nextTag] = await db
      .insert(schema.tags)
      .values([{ name: `old-match-${randomUUID()}` }, { name: `new-match-${randomUUID()}` }])
      .returning();
    const [rule] = await db
      .insert(schema.tagMatchingRules)
      .values({ rulebookId: rulebook.id, source: '', field: 'tags', key: 'staging-remote', value: 'staging-remote', action: 'match' })
      .returning();
    await db.insert(schema.tagMatchingTargets).values({ ruleId: rule.id, tagId: oldTag.id });
    const incoming: FanfictionPreview = {
      ...preview,
      tags: [oldTag.name],
      labelMappingVersion: 1,
      rawLabels: [{ field: 'tags', value: 'staging-remote' }],
    };
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) => consume(output, incoming));
    const original = await readFile(target);
    const job = await claim();
    const proposal = await run(job);
    await jobs.finish(job, 'review_required', proposal, 'metadata_review_required');
    const review = (await sources.metadataReview(libraryId, source.id, user))!;
    await sources.resolveMetadata(
      libraryId,
      source.id,
      {
        jobId: job.id,
        fingerprint: review.review.fingerprint,
        title: 'keep',
        description: 'keep',
        authors: 'keep',
        tags: 'select',
        selectedTags: [oldTag.name],
      },
      user,
    );
    await db.update(schema.tagMatchingTargets).set({ tagId: nextTag.id }).where(eq(schema.tagMatchingTargets.ruleId, rule.id));
    await db.update(schema.tagRulebooks).set({ version: 2 }).where(eq(schema.tagRulebooks.id, rulebook.id));
    const approved = (await jobs.claim())!;
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) =>
      consume(output, { ...incoming, tags: [nextTag.name], labelMappingVersion: 2 }),
    );
    const refreshed = await updates.run(approved, { ...document, tagMatching: { version: 2, rules: [] } }, authorize, new AbortController().signal);
    expect(refreshed?.preview?.tags).toEqual([nextTag.name]);
    expect(refreshed?.preparedUpdate?.approved).toBe(false);
    expect(refreshed?.metadataReview?.incoming.tags).toEqual([nextTag.name]);
    expect(await readFile(target)).toEqual(original);
    expect(runtime.update).toHaveBeenCalledTimes(2);
    const stale = await db.select().from(schema.revisionPublications).where(eq(schema.revisionPublications.ownerKey, job.id));
    expect(stale.some((p) => p.state === 'failed')).toBe(true);
    expect(stale.some((p) => p.state === 'prepared')).toBe(true);
  }, 60000);

  it('revalidates raw labels when recovering an already installed update after matches change', async () => {
    const [rulebook] = await db
      .insert(schema.tagRulebooks)
      .values({ userId: user.id })
      .onConflictDoUpdate({ target: schema.tagRulebooks.userId, set: { version: 1 } })
      .returning();
    await db.insert(schema.libraryTagRulebooks).values({ libraryId, rulebookId: rulebook.id });
    const [oldTag] = await db.select().from(schema.tags).where(eq(schema.tags.name, 'Source tag'));
    const [nextTag] = await db
      .insert(schema.tags)
      .values({ name: `current-match-${randomUUID()}` })
      .returning();
    const [rule] = await db
      .insert(schema.tagMatchingRules)
      .values({ rulebookId: rulebook.id, source: '', field: 'tags', key: 'remote', value: 'remote', action: 'match' })
      .returning();
    await db.insert(schema.tagMatchingTargets).values({ ruleId: rule.id, tagId: oldTag.id });
    const incoming: FanfictionPreview = { ...preview, labelMappingVersion: 1, rawLabels: [{ field: 'tags', value: 'remote' }] };
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) => consume(output, incoming));
    const job = await claim();
    vi.spyOn(sources, 'completeUpdate').mockRejectedValueOnce(new ConflictException('Completion interrupted'));
    await expect(run(job)).rejects.toThrow('Completion interrupted');
    expect(await readFile(target)).toEqual(await readFile(output));
    await jobs.finish(job, 'cancelled');
    await db.update(schema.tagMatchingTargets).set({ tagId: nextTag.id }).where(eq(schema.tagMatchingTargets.ruleId, rule.id));
    await db.update(schema.tagRulebooks).set({ version: 2 }).where(eq(schema.tagRulebooks.id, rulebook.id));
    await module.get(FanfictionRecoveryService).recover();
    const recovered = await jobs.get(libraryId, job.id, user);
    expect(recovered.state).toBe('succeeded');
    expect(recovered.result?.preview).toMatchObject({ tags: [nextTag.name], labelMappingVersion: 2 });
    const assigned = await db.select({ tagId: schema.bookTags.tagId }).from(schema.bookTags).where(eq(schema.bookTags.bookId, source.bookId!));
    expect(assigned).toEqual([{ tagId: nextTag.id }]);
    const [saved] = await db.select().from(schema.fanfictionSources).where(eq(schema.fanfictionSources.id, source.id));
    expect(saved).toMatchObject({ rawLabels: incoming.rawLabels, labelMappingVersion: 2 });
    expect(runtime.update).toHaveBeenCalledTimes(1);
  }, 60000);

  it('recovers an approved update without losing the chosen tags or creating another review', async () => {
    const incoming = { ...preview, tags: ['Approved tag'] };
    runtime.update.mockImplementationOnce(async (_operation, _url, _document, _prepare, consume) => consume(output, incoming));
    const job = await claim();
    const result = await run(job);
    await jobs.finish(job, 'review_required', result, 'metadata_review_required');
    const review = (await sources.metadataReview(libraryId, source.id, user))!;
    await sources.resolveMetadata(
      libraryId,
      source.id,
      {
        jobId: job.id,
        fingerprint: review.review.fingerprint,
        title: 'keep',
        description: 'keep',
        authors: 'keep',
        tags: 'select',
        selectedTags: ['Approved tag'],
      },
      user,
    );
    const approved = (await jobs.claim())!;
    vi.spyOn(sources, 'completeUpdate').mockRejectedValueOnce(new ConflictException('Completion interrupted'));
    await expect(run(approved)).rejects.toThrow('Completion interrupted');
    await jobs.finish(approved, 'cancelled');
    await module.get(FanfictionRecoveryService).recover();
    expect((await jobs.get(libraryId, job.id, user)).state).toBe('succeeded');
    expect(await sources.metadataReview(libraryId, source.id, user)).toBeNull();
    const tags = await db
      .select({ name: schema.tags.name })
      .from(schema.bookTags)
      .innerJoin(schema.tags, eq(schema.tags.id, schema.bookTags.tagId))
      .where(eq(schema.bookTags.bookId, source.bookId!));
    expect(tags.map((row) => row.name)).toEqual(['Approved tag']);
    expect(runtime.update).toHaveBeenCalledTimes(1);
  }, 180_000);

  it('holds source metadata completion until its durable publication can be recovered', async () => {
    const job = await claim('refresh');
    vi.spyOn(sources, 'completeUpdate').mockRejectedValueOnce(new ConflictException('Completion interrupted'));
    await expect(run(job)).rejects.toThrow('Completion interrupted');
    expect(await jobs.finish(job, 'failed', null, 'runtime_failed')).toBe(true);
    expect((await jobs.retry(libraryId, job.id, user)).state).toBe('queued');
    const retry = (await jobs.claim())!;
    const result = await run(retry);
    expect(result?.revisionId).toBeTruthy();
    expect(runtime.update).toHaveBeenCalledTimes(1);
    expect(await sources.get(libraryId, source.id, user)).toMatchObject({ chapterCount: 2, wordCount: 123456 });
    expect(await db.select().from(schema.bookFileRevisions).where(eq(schema.bookFileRevisions.bookFileId, fileId))).toHaveLength(2);
  }, 30_000);
  it('keeps original bytes and revision when regenerated output has no semantic changes', async () => {
    await epub(output, 'Original passage');
    const original = await readFile(target);
    const job = await claim();
    const result = await run(job);
    expect(result?.noChange).toBe(true);
    expect(await readFile(target)).toEqual(original);
    expect(await db.select().from(schema.bookFileRevisions).where(eq(schema.bookFileRevisions.bookFileId, fileId))).toHaveLength(1);
    expect(await jobs.finish(job, 'no_change', result)).toBe(true);
    expect(await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.libraryId, libraryId))).toHaveLength(0);
  }, 60_000);

  it('reconciles cancellation after publication with source metadata and one activity event', async () => {
    const job = await claim();
    vi.spyOn(sources, 'completeUpdate').mockRejectedValueOnce(new ConflictException('Completion interrupted'));
    await expect(run(job)).rejects.toThrow('Completion interrupted');
    await jobs.cancel(libraryId, job.id, user);
    await module.get(FanfictionRecoveryService).recover();
    expect(await sources.get(libraryId, source.id, user)).toMatchObject({ state: 'paused', nextCheckAt: null, chapterCount: 2 });
    expect(await jobs.get(libraryId, job.id, user)).toMatchObject({
      state: 'succeeded',
      cancellationRequested: true,
      result: { bookFileId: fileId },
    });
    expect(await jobs.finish(job, 'failed')).toBe(false);
    await module.get(FanfictionRecoveryService).recover();
    expect(await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.jobId, job.id))).toHaveLength(1);
    expect(runtime.update).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('acknowledges successful journals without changing source settings or duplicating activity', async () => {
    const job = await claim();
    const result = await run(job);
    await jobs.finish(job, 'succeeded', result);
    const before = await sources.get(libraryId, source.id, user);
    await module.get(FanfictionRecoveryService).recover();
    expect(await sources.get(libraryId, source.id, user)).toEqual(before);
    expect(
      (await db.select().from(schema.revisionPublications).where(eq(schema.revisionPublications.ownerKey, job.id)))[0].ownerSettledAt,
    ).not.toBeNull();
    expect(await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.jobId, job.id))).toHaveLength(1);
  }, 60_000);
  it('rejects source changes during a download before file publication', async () => {
    const original = await readFile(target);
    const job = await claim();
    const inspect = module.get(EpubManifestService);
    const originalInspect = inspect.inspect.bind(inspect);
    vi.spyOn(inspect, 'inspect').mockImplementation(async (path) => {
      const manifest = await originalInspect(path);
      if (path === output) await sources.update(libraryId, source.id, { version: source.version, state: 'paused' }, user);
      return manifest;
    });
    await expect(run(job)).rejects.toThrow('changed');
    expect(await readFile(target)).toEqual(original);
  }, 30_000);
  it('queues due sources once across concurrent schedulers and respects manual mode', async () => {
    expect((await Promise.all([jobs.enqueueDue(), jobs.enqueueDue()])).reduce((a, b) => a + b)).toBe(1);
    const rows = await db.select().from(schema.fanfictionJobs).where(eq(schema.fanfictionJobs.sourceId, source.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ scheduled: true, sourceVersion: source.version, kind: 'update' });
    await db.delete(schema.fanfictionJobs).where(eq(schema.fanfictionJobs.sourceId, source.id));
    await db
      .update(schema.fanfictionSources)
      .set({ intervalMinutes: null, nextCheckAt: sql`now() - interval '1 minute'` })
      .where(eq(schema.fanfictionSources.id, source.id));
    expect(await jobs.enqueueDue()).toBe(0);
  });
  async function activityEvent() {
    await db.transaction((tx) =>
      recordFanfictionActivity(tx, {
        libraryId,
        userId: user.id,
        sourceId: source.id,
        eventKey: `${source.id}:test`,
        kind: 'updated',
        title: 'Updated story',
        bookId: source.bookId,
      }),
    );
  }
  it('commits notifications and outbox acknowledgements atomically and deduplicates concurrent dispatch', async () => {
    await activityEvent();
    const repo = module.get(NotificationRepository);
    const insert = repo.insertInTransaction.bind(repo);
    vi.spyOn(repo, 'insertInTransaction').mockImplementationOnce(async (row, tx) => {
      await insert(row, tx);
      throw new ConflictException('Notification commit interrupted');
    });
    const activity = module.get(FanfictionActivityService);
    await activity.dispatch();
    expect(await db.select().from(schema.notifications).where(eq(schema.notifications.userId, user.id))).toHaveLength(0);
    await db
      .update(schema.fanfictionActivity)
      .set({ notificationRunAfter: sql`now()` })
      .where(eq(schema.fanfictionActivity.libraryId, libraryId));
    const second = new FanfictionActivityService(db, module.get(FanfictionAccessService), module.get(UserService), module.get(NotificationService));
    await Promise.all([activity.dispatch(), second.dispatch()]);
    await activity.dispatch();
    expect(await db.select().from(schema.notifications).where(eq(schema.notifications.userId, user.id))).toHaveLength(1);
    const events = await activity.list(libraryId, { limit: 50 }, user);
    expect(events.items).toHaveLength(1);
    expect(events.nextCursor).toBeNull();
    expect(await activity.list(libraryId + 100000, { limit: 50 }, user)).toEqual({ items: [], nextCursor: null });
    await expect(activity.list(libraryId + 100000, { limit: 50, cursor: events.items[0].id }, user)).rejects.toThrow('not found in this library');
  });
  it('suppresses queued notifications after library access is revoked', async () => {
    await activityEvent();
    vi.spyOn(module.get(FanfictionAccessService), 'administer').mockRejectedValue(new ForbiddenException());
    await module.get(FanfictionActivityService).dispatch();
    expect(await db.select().from(schema.notifications).where(eq(schema.notifications.userId, user.id))).toHaveLength(0);
    const [event] = await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.libraryId, libraryId));
    expect(event.notifiedAt).not.toBeNull();
  });
  it('respects notification preferences while keeping durable activity', async () => {
    await activityEvent();
    await db
      .update(schema.users)
      .set({ settings: { notificationPreferences: { fanfiction: 'off' } } })
      .where(eq(schema.users.id, user.id));
    await module.get(FanfictionActivityService).dispatch();
    expect(await db.select().from(schema.notifications).where(eq(schema.notifications.userId, user.id))).toHaveLength(0);
    expect((await module.get(FanfictionActivityService).list(libraryId, { limit: 50 }, user)).items).toHaveLength(1);
  });
  it('reschedules interrupted updates without asking the reader to intervene', async () => {
    const job = await claim();
    await db
      .update(schema.fanfictionJobs)
      .set({ attempts: 3, leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(schema.fanfictionJobs.id, job.id));
    expect(await jobs.claim()).toBeNull();
    expect(await jobs.get(libraryId, job.id, user)).toMatchObject({ state: 'queued', attempts: 3, errorCode: 'worker_lease_expired' });
    expect(await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.jobId, job.id))).toHaveLength(0);
    expect((await sources.get(libraryId, source.id, user)).attentionCode).toBeNull();
  });
  it('records failed imports even when authentication fails before a source is reserved', async () => {
    await jobs.importStory(libraryId, { url: 'https://example.org/story/unknown', folderId: source.folderId!, idempotencyKey: randomUUID() }, user);
    const job = (await jobs.claim())!;
    expect(await jobs.finish(job, 'configuration_blocked', null, 'authentication_required')).toBe(true);
    const [event] = await db.select().from(schema.fanfictionActivity).where(eq(schema.fanfictionActivity.jobId, job.id));
    expect(event).toMatchObject({ kind: 'attention', errorCode: 'authentication_required', sourceId: null, libraryId, userId: user.id });
  });
  it('paginates batches with PostgreSQL microsecond timestamps without dropping records', async () => {
    const createdAt = sql`'2026-01-01 00:00:00.123456+00'::timestamptz`;
    await db.update(schema.fanfictionSources).set({ createdAt }).where(eq(schema.fanfictionSources.id, source.id));
    const sourceRows = Array.from({ length: 104 }, (_, i) => ({
      libraryId,
      createdBy: user.id,
      maintainerUserId: user.id,
      updatePolicy: 'review',
      canonicalUrl: `https://example.org/story/batch-${i}`,
      canonicalKey: createHash('sha256').update(`batch-${i}`).digest('hex'),
      site: 'example.org',
      title: `Story ${i}`,
      importOperationId: randomUUID(),
      relativePath: `batch-${i}.epub`,
      createdAt,
    }));
    await db.insert(schema.fanfictionSources).values(sourceRows);
    const jobRows = Array.from({ length: 105 }, () => ({
      libraryId,
      userId: user.id,
      tokenVersion: user.tokenVersion,
      idempotencyKey: randomUUID(),
      kind: 'preview' as const,
      state: 'succeeded' as const,
      url: preview.canonicalUrl,
      site: preview.site,
      createdAt,
    }));
    await db.insert(schema.fanfictionJobs).values(jobRows);
    const activityRows = Array.from({ length: 105 }, () => ({
      libraryId,
      userId: user.id,
      eventKey: randomUUID(),
      kind: 'imported' as const,
      title: 'Imported story',
      createdAt,
    }));
    await db.insert(schema.fanfictionActivity).values(activityRows);
    for (const service of [sources, jobs, module.get(FanfictionActivityService)]) {
      let cursor: string | undefined;
      const ids: string[] = [];
      for (let page = 0; page < 4; page++) {
        const result = await service.list(libraryId, { limit: 50, cursor }, user);
        ids.push(...result.items.map((row) => row.id));
        cursor = result.nextCursor ?? undefined;
        if (!cursor) break;
      }
      expect(ids).toHaveLength(105);
      expect(new Set(ids).size).toBe(105);
    }
  });
  it('rolls back to retained bytes with a new revision and pauses updates without contacting the runtime', async () => {
    const catalog = module.get(RevisionCatalogService);
    const original = await catalog.current(fileId, libraryId);
    const originalBytes = await readFile(target);
    const updateJob = await claim();
    const update = await run(updateJob);
    await jobs.finish(updateJob, 'succeeded', update);
    const request = { idempotencyKey: randomUUID(), revisionId: original.id, expectedRevisionId: update!.revisionId! };
    const queued = await sources.rollback(libraryId, source.id, request, user);
    expect((await sources.rollback(libraryId, source.id, request, user)).id).toBe(queued.id);
    const rollbackJob = (await jobs.claim())!;
    const rollback = module.get(FanfictionRollbackService);
    vi.spyOn(sources, 'completeRollback').mockRejectedValueOnce(new ConflictException('Rollback completion interrupted'));
    await expect(rollback.run(rollbackJob, authorize, new AbortController().signal)).rejects.toThrow('completion interrupted');
    await jobs.finish(rollbackJob, 'failed', null, 'runtime_failed');
    await jobs.retry(libraryId, rollbackJob.id, user);
    const retry = (await jobs.claim())!;
    const result = await rollback.run(retry, authorize, new AbortController().signal);
    expect(result?.revisionId).not.toBe(original.id);
    expect(result?.revisionId).not.toBe(update?.revisionId);
    expect(await readFile(target)).toEqual(originalBytes);
    expect((await catalog.current(fileId, libraryId)).reason).toBe('rollback');
    expect(await sources.get(libraryId, source.id, user)).toMatchObject({ state: 'paused', nextCheckAt: null });
    expect(runtime.update).toHaveBeenCalledTimes(1);
    const history = await catalog.list(fileId, libraryId);
    expect(history.items).toHaveLength(3);
    expect(history.items.filter((row) => row.canRollback)).toHaveLength(1);
    expect(history.currentRevisionId).toBe(result?.revisionId);
  }, 60_000);
  it.each([false, true])(
    'restores chapter counts and disabled checks with the retained EPUB, recovery=%s',
    async (recover) => {
      const catalog = module.get(RevisionCatalogService);
      await chapterEpub(target, ['original first chapter', 'original second chapter']);
      await revisions.observeFile(fileId, {});
      const original = await catalog.current(fileId, libraryId);
      const originalBytes = await readFile(target);
      await db.update(schema.fanfictionSources).set({ chapterCount: 2 }).where(eq(schema.fanfictionSources.id, source.id));
      await chapterEpub(output, ['original first chapter', 'original second chapter', 'new third chapter']);
      runtime.update.mockImplementationOnce(async (_operation, _url, _document, prepare, consume) => {
        await prepare(join(directory, 'before-restore.epub'));
        return consume(output, { ...preview, chapterCount: 3 });
      });
      const updateJob = await claim();
      const update = await run(updateJob);
      await jobs.finish(updateJob, 'succeeded', update);
      expect((await sources.get(libraryId, source.id, user)).chapterCount).toBe(3);
      await sources.rollback(
        libraryId,
        source.id,
        {
          idempotencyKey: randomUUID(),
          revisionId: original.id,
          expectedRevisionId: update!.revisionId!,
        },
        user,
      );
      const rollbackJob = (await jobs.claim())!;
      const rollback = module.get(FanfictionRollbackService);
      if (recover) {
        vi.spyOn(sources, 'completeRollback').mockRejectedValueOnce(new ConflictException('Completion interrupted'));
        await expect(rollback.run(rollbackJob, authorize, new AbortController().signal)).rejects.toThrow('Completion interrupted');
        await jobs.finish(rollbackJob, 'failed', null, 'runtime_failed');
        await module.get(FanfictionRecoveryService).recover();
        expect((await jobs.get(libraryId, rollbackJob.id, user)).state).toBe('succeeded');
      } else {
        const result = await rollback.run(rollbackJob, authorize, new AbortController().signal);
        await jobs.finish(rollbackJob, 'succeeded', result);
      }
      expect(await sources.get(libraryId, source.id, user)).toMatchObject({
        chapterCount: 2,
        state: 'paused',
        metadataReviewPending: false,
        nextCheckAt: null,
        tracking: { enabled: false },
      });
      expect(await readFile(target)).toEqual(originalBytes);
      await expect(db.transaction((tx) => catalog.chapterCount(tx, fileId, libraryId + 1, original.id))).rejects.toThrow(
        'Revision not found in this library',
      );
    },
    60_000,
  );
  it('rejects a retained EPUB whose bytes changed after choosing rollback', async () => {
    const catalog = module.get(RevisionCatalogService);
    const original = await catalog.current(fileId, libraryId);
    const updateJob = await claim();
    const update = await run(updateJob);
    await jobs.finish(updateJob, 'succeeded', update);
    const before = await readFile(target);
    await sources.rollback(
      libraryId,
      source.id,
      { idempotencyKey: randomUUID(), revisionId: original.id, expectedRevisionId: update!.revisionId! },
      user,
    );
    const retained = catalog.retained.bind(catalog);
    vi.spyOn(catalog, 'retained').mockImplementationOnce(async (...args) => {
      const selected = await retained(...args);
      await epub(selected.path, 'Unexpected replacement of the retained copy');
      return selected;
    });
    await expect(module.get(FanfictionRollbackService).run((await jobs.claim())!, authorize, new AbortController().signal)).rejects.toThrow(
      'checksum',
    );
    expect(await readFile(target)).toEqual(before);
    expect((await catalog.current(fileId, libraryId)).id).toBe(update?.revisionId);
  }, 60_000);
  it('keeps website access problems out of every review scope even when metadata is pending', async () => {
    for (const code of FANFICTION_WEBSITE_ACCESS_ERRORS) {
      await db
        .update(schema.fanfictionSources)
        .set({ attentionCode: code, metadataReviewPending: true, state: 'configuration_blocked' })
        .where(eq(schema.fanfictionSources.id, source.id));
      for (const reviewScope of ['attention', 'pending', 'all'] as const) {
        const page = await sources.list(libraryId, { limit: 10, reviewScope }, user);
        expect(page.items, `${reviewScope}: ${code}`).toEqual([]);
        expect(page.total).toBe(0);
      }
    }
    await db
      .update(schema.fanfictionSources)
      .set({ attentionCode: 'metadata_review_required', metadataReviewPending: true, state: 'review_required' })
      .where(eq(schema.fanfictionSources.id, source.id));
    expect((await sources.list(libraryId, { limit: 10, reviewScope: 'attention' }, user)).items.map((entry) => entry.id)).toEqual([source.id]);
    await db
      .update(schema.fanfictionSources)
      .set({ attentionCode: 'source_chapter_reduction', metadataReviewPending: false })
      .where(eq(schema.fanfictionSources.id, source.id));
    expect((await sources.list(libraryId, { limit: 10, reviewScope: 'attention' }, user)).items.map((entry) => entry.id)).toEqual([source.id]);
    await db
      .update(schema.fanfictionSources)
      .set({ attentionCode: null, metadataReviewPending: false, state: 'active' })
      .where(eq(schema.fanfictionSources.id, source.id));
    expect((await sources.list(libraryId, { limit: 10, reviewScope: 'attention' }, user)).items).toEqual([]);
    expect((await sources.list(libraryId, { limit: 10, reviewScope: 'all' }, user)).items.map((entry) => entry.id)).toEqual([source.id]);
  });
  it('projects library metadata and filters by genres, tags, fandom and publication', async () => {
    const managed = module.get(ManagedMetadataService);
    await db.transaction((tx) =>
      managed.apply(
        tx,
        source.bookId!,
        { key: `fanfiction:${source.id}`, libraryId },
        { title: 'My library title', description: '', authors: ['My author'], tags: ['Personal, tag'] },
      ),
    );
    await module.get(MetadataService).replaceGenres(source.bookId!, ['Fantasy'], { emitEvent: false });
    await db
      .update(schema.fanfictionSources)
      .set({ categories: { fandoms: ['Fandom'], relationships: [], characters: [], warnings: [], rating: '' }, storyStatus: 'Completed' })
      .where(eq(schema.fanfictionSources.id, source.id));
    for (const filter of [
      { search: 'My author' },
      { tag: 'Personal, tag' },
      { genre: 'fantasy' },
      { fandom: 'fandom' },
      { publication: 'complete' as const },
    ])
      expect((await sources.list(libraryId, { limit: 10, ...filter }, user)).items, JSON.stringify(filter)).toHaveLength(1);
    const matches = await sources.list(
      libraryId,
      { limit: 10, search: 'My author', tag: 'Personal, tag', genre: 'fantasy', fandom: 'fandom', publication: 'complete', sort: 'updated' },
      user,
    );
    expect(matches.items).toHaveLength(1);
    expect(matches.items[0]).toMatchObject({
      title: 'My library title',
      authors: ['My author'],
      sourceTitle: preview.title,
      reading: { status: 'unread' },
    });
    expect((await sources.list(libraryId, { limit: 10, genre: 'Romance' }, user)).items).toEqual([]);
    expect((await sources.list(libraryId, { limit: 10, view: 'new' }, user)).items).toEqual([]);
  }, 60_000);
  it('uses only the current reader position and excludes generated pages from chapter counts', async () => {
    const [file] = await db.select().from(schema.bookFiles).where(eq(schema.bookFiles.id, fileId));
    const [revision] = await db.select().from(schema.bookFileRevisions).where(eq(schema.bookFileRevisions.id, file.currentRevisionId!));
    const chapter = revision.chapters[0];
    await db
      .update(schema.bookFileRevisions)
      .set({
        chapters: [
          { ...chapter, index: 0, href: 'title.xhtml', sourceUrl: undefined },
          { ...chapter, index: 1, href: 'one.xhtml', sourceUrl: 'https://example.org/chapter/1' },
          { ...chapter, index: 2, href: 'two.xhtml', sourceUrl: 'https://example.org/chapter/2' },
        ],
      })
      .where(eq(schema.bookFileRevisions.id, revision.id));
    await db.update(schema.fanfictionSources).set({ chapterCount: 2 }).where(eq(schema.fanfictionSources.id, source.id));
    const eventId = randomUUID();
    await db.insert(schema.canonicalReadingEvents).values({
      userId: user.id,
      bookFileId: fileId,
      id: eventId,
      deviceId: 'ux-reader',
      deviceSequence: 1,
      resetGeneration: 0,
      occurredAt: new Date(),
      anchor: {
        revision: revision.id,
        chapterIndex: 1,
        chapterHref: 'old-name.xhtml',
        chapterSourceUrl: 'https://example.org/chapter/1',
        chapterFraction: 1,
        bookFraction: 0.5,
      },
    });
    await db.insert(schema.readingEventHeads).values({ userId: user.id, bookFileId: fileId, eventId });
    const reader = module.get(FanfictionReaderService);
    expect((await reader.project([{ ...source, chapterCount: 2 }], user.id))[0].reading).toMatchObject({
      readChapters: 1,
      unreadChapters: 1,
      nextChapterHref: 'two.xhtml',
    });
    expect((await reader.project([{ ...source, chapterCount: 2 }], user.id + 99999))[0].reading).toMatchObject({ status: 'unread', readChapters: 0 });
  });
});
