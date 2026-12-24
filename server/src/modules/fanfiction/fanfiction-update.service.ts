import { dirname, basename } from 'node:path';
import {
  changedTextExcerpts,
  chapterConflicts,
  chapterDifferences,
  differentStory,
  localChapterEdits,
  storyChapterChanges,
  storyUpdateSafety,
} from './fanfiction-chapter-changes';
import { FanfictionReviewService } from './fanfiction-review.service';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { FanfictionJob, FanfictionPreview, FanfictionConnectionDocument, FanfictionImportProgress } from '@bookorbit/types';
import type * as schema from '../../db/schema';
import { BookRevisionService } from '../book-revision/book-revision.service';
import { EpubManifestService } from '../book-revision/epub-manifest.service';
import { RevisionCatalogService } from '../book-revision/revision-catalog.service';
import { RevisionDownloadService } from '../book-revision/revision-download.service';
import { RevisionPublicationService } from '../book-revision/revision-publication.service';
import type { RevisionPublicationAuthority } from '../book-revision/revision-publication-authority';
import { FanficfareRuntimeService } from './fanficfare-runtime.service';
import { FanfictionSourceService } from './fanfiction-source.service';
import { MetadataService } from '../metadata/metadata.service';

import type { FanfictionCookieSink } from './fanfiction-cookies';

type Job = typeof schema.fanfictionJobs.$inferSelect;

@Injectable()
export class FanfictionUpdateService {
  constructor(
    private readonly reviews: FanfictionReviewService,
    private readonly runtime: FanficfareRuntimeService,
    private readonly sources: FanfictionSourceService,
    private readonly revisions: BookRevisionService,
    private readonly catalog: RevisionCatalogService,
    private readonly downloads: RevisionDownloadService,
    private readonly publications: RevisionPublicationService,
    private readonly manifests: EpubManifestService,
    private readonly metadata: MetadataService,
  ) {}

  async run(
    job: Job,
    document: FanfictionConnectionDocument,
    authorize: () => Promise<unknown>,
    signal: AbortSignal,
    saveCookies?: FanfictionCookieSink,
    reportProgress?: (progress: FanfictionImportProgress) => Promise<void>,
  ): Promise<FanfictionJob['result']> {
    if (job.result?.revisionId) return job.result;
    const source = await this.sources.updateContext(job);
    const fileId = source.bookFileId!;
    const access = async () => {
      if (signal.aborted) throw new ConflictException('Story update was cancelled');
      await authorize();
    };
    if (job.result?.preview && document.tagMatching && job.result.preview.labelMappingVersion !== document.tagMatching.version) {
      const staleAuthority: RevisionPublicationAuthority = {
        ownerKey: job.id,
        authorize: async (tx) => {
          await access();
          await this.sources.assertUpdatable(job, tx, false);
        },
      };
      const stale = await this.publications.ownedPublication(fileId, source.libraryId, staleAuthority);
      if (stale && stale.state !== 'prepared')
        throw new ConflictException({
          message: 'The installed update needs to finish recovery with current tag matches.',
          errorCode: 'tag_matches_changed_after_publication',
        });
      if (stale) await this.publications.cancel(stale.id, source.libraryId, staleAuthority);
      await this.sources.resetStaleUpdate(job);
    }
    const authority: RevisionPublicationAuthority = {
      ownerKey: job.id,
      authorize: async (tx) => {
        await access();
        await this.sources.assertUpdatable(job, tx);
      },
    };
    const finish = async (revisionId: string, noChange: boolean, preview?: FanfictionPreview) => {
      await access();
      const file = await this.catalog.fileLocation(fileId, source.libraryId);
      if (file.bookId !== source.bookId) throw new ConflictException('The managed book identity changed');
      await this.metadata.refreshCoverForBook(file.bookId, file.absolutePath, 'epub');
      await access();
      return this.sources.completeUpdate(job, { sourceId: source.id, bookId: source.bookId!, bookFileId: fileId, revisionId, noChange }, preview);
    };
    const owned = await this.publications.ownedPublication(fileId, source.libraryId, authority);
    if (job.result?.preparedUpdate && job.result.preview && !job.result.revisionId && (job.result.preparedUpdate.noChange || owned)) {
      job.result = await this.reviews.prepare(job, job.result.preview, job.result.preparedUpdate.noChange, true, source.updatePolicy === 'safe');
      if (job.result.contentReview && !job.result.contentReview.approved) return job.result;
      if (job.result.metadataReview && !job.result.preparedUpdate?.approved) return job.result;
      if (job.result.preparedUpdate!.noChange) return finish(job.expectedRevisionId!, true, job.result.preview);
    }
    const approvedAuthority = {
      ...authority,
      commit: async (tx: Parameters<typeof authority.authorize>[0]) => {
        await this.reviews.apply(tx, job, source.bookId!);
      },
      authorize: async (tx: Parameters<typeof authority.authorize>[0]) => {
        await authority.authorize(tx);
        await this.reviews.assertApproved(job, tx);
      },
    };
    if (owned) {
      const installed = await this.publications.resume(owned.id, source.libraryId, approvedAuthority);
      return finish(installed.revisionId, false, job.result?.preview);
    }
    await access();
    await this.catalog.requireFile(fileId, source.libraryId);
    await this.revisions.observeFile(fileId, {});
    const current = await this.catalog.current(fileId, source.libraryId);
    let previousManifest = {
      version: 1 as const,
      chapters: current.chapters ?? [],
      contentHash: current.contentHash ?? '',
      metadataHash: current.metadataHash ?? '',
      coverHash: current.coverHash,
    };
    const expected = await this.sources.expectRevision(job, current.id);
    if (expected !== current.id)
      throw new ConflictException({ message: 'Installed EPUB changed before the update could resume', errorCode: 'saved_epub_changed' });
    if (job.kind !== 'update' && job.kind !== 'refresh') throw new BadRequestException('Invalid source update operation');
    const scope = {
      libraryId: job.libraryId,
      userId: job.userId,
      sourceId: source.id,
      jobId: job.id,
      restartId: job.kind === 'refresh' ? job.id : undefined,
    };
    const edits = localChapterEdits(current.createdAt ? await this.catalog.recentChapterRevisions(fileId, job.libraryId, current.createdAt) : []);
    const recheckChapterUrls = [...edits.values()].map(({ sourceUrl }) => sourceUrl);
    const candidate =
      job.result?.contentReview?.candidateSha256 && job.result.preview
        ? { sha256: job.result.contentReview.candidateSha256, preview: job.result.preview }
        : undefined;
    let savedPath = '';
    return this.runtime.update(
      job.kind,
      source.canonicalUrl,
      document,
      async (path) => {
        savedPath = path;
        const snapshot = await this.downloads.download(fileId, source.libraryId, expected, access);
        await pipeline(snapshot.stream, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
        previousManifest = await this.manifests.inspect(path);
      },
      async (path, preview, unchangedEdition, savedEditionPreserved) => {
        await access();
        if (unchangedEdition && preview.canonicalUrl === source.canonicalUrl) return finish(expected, true);
        const matches = await this.sources.sameStory(preview.canonicalUrl, source.canonicalUrl, signal);
        const publisherEdition = source.site === 'aspartanswarchronicles.com';
        if (!matches || (publisherEdition && source.updatePolicy !== 'safe' && preview.chapterCount < source.chapterCount))
          throw new BadRequestException({
            message: 'The downloaded story does not match the saved source or chapter count',
            errorCode: !matches ? 'source_identity_mismatch' : 'source_chapter_reduction',
          });
        let next = await this.manifests.inspect(path);
        if (differentStory(source, preview, previousManifest, next))
          throw new BadRequestException({
            message: 'The website returned a different title, author and chapter text',
            errorCode: 'source_identity_mismatch',
          });
        if (next.chapters.some((c) => c.membershipNotice))
          throw new BadRequestException({ message: 'StoriesOnline returned a membership preview', errorCode: 'access_denied' });
        const historical = edits.size ? await this.sources.savedChapterDecisions(job) : [];
        const conflicts = chapterConflicts(previousManifest, next, edits, [...historical, ...(job.result?.contentReview?.chapters ?? [])]);
        if (conflicts.some((chapter) => !chapter.decision)) {
          const [savedText, websiteText] = await Promise.all([this.manifests.chapterTextReader(savedPath), this.manifests.chapterTextReader(path)]);
          for (const conflict of conflicts.slice(0, 100)) {
            const [before, after] = await Promise.all([savedText(conflict.savedHref), websiteText(conflict.websiteHref)]);
            if (before !== after) Object.assign(conflict, changedTextExcerpts(before, after));
          }
          job.result = await this.reviews.prepare(job, preview, false, false, source.updatePolicy === 'safe');
          job.result.changes = storyChapterChanges(previousManifest, next);
          job.result.contentReview = {
            approved: false,
            previousState: source.state === 'paused' ? 'paused' : 'active',
            chapters: conflicts,
            candidateSha256: await this.runtime.saveReviewCandidate(scope, path),
          };
          await this.sources.recordChapterChanges(job);
          return job.result;
        }
        if (basename(path) === 'output.epub' && !savedEditionPreserved && !publisherEdition) {
          const websiteChapters = conflicts.filter((chapter) => chapter.decision === 'website').map((chapter) => chapter.websiteHref);
          const outcome = (await this.runtime.execute({ operation: 'preserve_edition', websiteChapters }, dirname(path), signal)) as {
            preserved: 'appended' | 'unchanged' | null;
          };
          if (outcome.preserved === 'unchanged') {
            next = previousManifest;
          } else if (outcome.preserved === 'appended') {
            next = await this.manifests.inspect(path);
          } else {
            throw new ConflictException({
              message: 'The website edition could not be applied without replacing the saved EPUB.',
              errorCode: 'chapter_lock_conflict',
            });
          }
        }
        if (!publisherEdition) {
          const installedCount = next.chapters.filter((chapter) => !chapter.generated && chapter.sourceUrl).length;
          if (installedCount > preview.chapterCount) preview = { ...preview, chapterCount: installedCount };
        }
        const safety = storyUpdateSafety(previousManifest, next);
        const removedPlaceholder =
          previousManifest.chapters.some((c) => c.generated && c.sourceUrl && c.title === 'Home') &&
          !next.chapters.some((c) => c.generated && c.sourceUrl && c.title === 'Home');
        if (
          !removedPlaceholder &&
          !safety.reordered &&
          !safety.inserted &&
          !safety.removed &&
          previousManifest.contentHash === next.contentHash &&
          current.coverHash === next.coverHash
        ) {
          await this.revisions.observeFile(fileId, {});
          if ((await this.catalog.current(fileId, source.libraryId)).id !== expected)
            throw new ConflictException('Installed EPUB changed during update');
          job.result = await this.reviews.prepare(job, preview, true, false, source.updatePolicy === 'safe');
          if (job.result.metadataReview && !job.result.preparedUpdate?.approved) return job.result;
          return finish(expected, true, preview);
        }
        job.result = await this.reviews.prepare(job, preview, false, false, source.updatePolicy === 'safe');
        job.result.changes = storyChapterChanges(previousManifest, next);
        job.result.changes = { ...job.result.changes, ...safety };
        if (source.updatePolicy === 'safe' && safety.safety === 'review_required') {
          const [savedText, websiteText] = await Promise.all([this.manifests.chapterTextReader(savedPath), this.manifests.chapterTextReader(path)]);
          job.result.changes.differences = await chapterDifferences(previousManifest, next, savedText, websiteText);
          job.result.contentReview = { approved: false, previousState: source.state === 'paused' ? 'paused' : 'active' };
        }
        if (previousManifest.coverHash && !next.coverHash)
          throw new BadRequestException({ message: 'The updated EPUB is missing its saved cover', errorCode: 'invalid_epub' });
        await this.runtime.validateUpdate(path, signal);
        const prepared = await this.publications.prepare(fileId, source.libraryId, expected, path, 'fanficfare', authority);
        await this.sources.recordChapterChanges(job);
        if (job.result.contentReview && !job.result.contentReview.approved) return job.result;
        if (job.result.metadataReview && !job.result.preparedUpdate?.approved) return job.result;
        const installed = await this.publications.resume(prepared.publicationId, source.libraryId, approvedAuthority);
        return finish(installed.revisionId, false, preview);
      },
      signal,
      saveCookies,
      source.updatePolicy === 'safe',
      scope,
      reportProgress,
      candidate,
      recheckChapterUrls,
    );
  }
}
