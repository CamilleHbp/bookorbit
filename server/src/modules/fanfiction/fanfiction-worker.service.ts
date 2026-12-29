import { TagMatchingService } from '../tag-matching/tag-matching.service';
import { ForbiddenException, ServiceUnavailableException, HttpException, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { FanfictionJob, FanfictionImportProgress } from '@bookorbit/types';
import { UserService } from '../user/user.service';
import { isChapterDownload, shouldRetryJob } from './fanfiction-download-retry';
import { FanfictionJobService } from './fanfiction-job.service';
import { FanfictionAccessService } from './fanfiction-access.service';
import { FanfictionConnectionService } from './fanfiction-connection.service';
import { FanficfareRuntimeService } from './fanficfare-runtime.service';
import { FanfictionImportService } from './fanfiction-import.service';
import { FanfictionUpdateService } from './fanfiction-update.service';
import { FanfictionRollbackService } from './fanfiction-rollback.service';
import { FanfictionDiscoveryService } from './fanfiction-discovery.service';
import { FanfictionAdoptionService } from './fanfiction-adoption.service';
import { FanfictionReplacementService } from './fanfiction-replacement.service';
import { FanfictionSourceBatchService } from './fanfiction-source-batch.service';

type ClaimedJob = NonNullable<Awaited<ReturnType<FanfictionJobService['claim']>>>;

@Injectable()
export class FanfictionWorkerService implements OnModuleDestroy {
  private readonly logger = new Logger(FanfictionWorkerService.name);
  private readonly active = new Map<AbortController, Promise<void>>();
  private claiming = false;
  private closing = false;

  constructor(
    private readonly tagMatching: TagMatchingService,
    private readonly jobs: FanfictionJobService,
    private readonly access: FanfictionAccessService,
    private readonly connections: FanfictionConnectionService,
    private readonly runtime: FanficfareRuntimeService,
    private readonly users: UserService,
    private readonly imports: FanfictionImportService,
    private readonly updates: FanfictionUpdateService,
    private readonly rollbacks: FanfictionRollbackService,
    private readonly discovery: FanfictionDiscoveryService,
    private readonly adoption: FanfictionAdoptionService,
    private readonly sourceBatches: FanfictionSourceBatchService,
    private readonly replacements: FanfictionReplacementService,
  ) {}

  @Interval(2000)
  async tick(): Promise<void> {
    if (this.closing || this.claiming || this.active.size >= 2) return;
    this.claiming = true;
    try {
      while (!this.closing && this.active.size < 2) {
        const job = await this.jobs.claim();
        if (!job || this.closing) break;
        const startedAt = Date.now();
        const controller = new AbortController();
        const task = this.run(job, controller)
          .catch(() => {
            this.logger.error(
              `[fanfiction.job] [fail] jobId=${job.id} libraryId=${job.libraryId} durationMs=${Date.now() - startedAt} errorClass=WorkerError - worker could not finalize the job`,
            );
          })
          .finally(() => this.active.delete(controller));
        this.active.set(controller, task);
      }
    } finally {
      this.claiming = false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    for (const controller of this.active.keys()) controller.abort();
    await Promise.allSettled(this.active.values());
  }

  private async authorized(job: ClaimedJob) {
    const user = await this.users.findByIdWithPermissions(job.userId);
    if (!user || user.tokenVersion !== job.tokenVersion) throw new ForbiddenException('Queued operation access was revoked');
    await this.access.administer(user, job.libraryId);
    return user;
  }

  private async run(job: ClaimedJob, controller: AbortController): Promise<void> {
    const startedAt = Date.now();
    let connection: { id: string; generation: number } | null = null;
    let websiteSite: string | undefined;
    const local = job.site === 'scribblehub.com' && job.kind === 'update' && this.runtime.scribble?.current?.jobId === job.id;
    let renewing = false;
    const timer = setInterval(() => {
      if (renewing) return;
      renewing = true;
      void (async () => {
        await this.authorized(job);
        if (!(await this.jobs.renew(job))) controller.abort();
      })()
        .catch(() => controller.abort())
        .finally(() => {
          renewing = false;
        });
    }, 15_000);
    this.logger.log(
      `[fanfiction.job] [start] jobId=${job.id} libraryId=${job.libraryId} userId=${job.userId} kind=${job.kind} attempt=${job.attempts} - job started`,
    );
    try {
      const user = await this.authorized(job);
      const authorizeCookies = async () => {
        const current = await this.authorized(job);
        if (controller.signal.aborted || !(await this.jobs.renew(job)))
          throw new ServiceUnavailableException({ errorCode: 'worker_lease_expired', message: 'Queued operation lease was lost' });
        return current;
      };
      const authorize = () => this.authorized(job);
      const signal = controller.signal;
      let result: FanfictionJob['result'];
      switch (job.kind) {
        case 'replacement':
          result = await this.replacements.run(job, authorize, signal);
          break;
        case 'source_batch':
          result = await this.sourceBatches.run(job, user, authorize, signal);
          break;
        case 'discovery':
          result = await this.discovery.run(job, authorize, signal);
          break;
        case 'adopt':
          result = await this.adoption.run(job, user, authorize, signal);
          break;
        case 'rollback':
          result = await this.rollbacks.run(job, authorize, signal);
          break;
        default: {
          const session = await this.connections.session(job.url, user, authorizeCookies);
          connection = local ? null : session.connection;
          websiteSite = session.site;
          const policy = await this.tagMatching.runtimePolicy(job.libraryId);
          const document = policy ? { ...session.document, tagMatching: policy } : session.document;
          const reportProgress = (progress: FanfictionImportProgress) => this.jobs.reportProgress(job, progress);
          if (job.kind === 'import') result = await this.imports.run(job, user, document, authorize, signal, session.saveCookies, reportProgress);
          else if (job.kind === 'update' || job.kind === 'refresh')
            result = await this.updates.run(job, document, authorize, signal, session.saveCookies, reportProgress);
          else result = { preview: await this.runtime.preview(job.url, document, signal, session.saveCookies) };
        }
      }
      await this.authorized(job);
      if (connection) await this.connections.outcome(connection, job.userId);
      const continuation = result?.discovery?.finished === false || result?.selection?.finished === false;
      const storyReview =
        result?.contentReview && !result.contentReview.approved
          ? 'content_review_required'
          : result?.metadataReview && !result.preparedUpdate?.approved
            ? 'metadata_review_required'
            : result?.importReview && !result.importReview.approved
              ? 'import_review_required'
              : null;
      const needsReview = !!storyReview || (result?.selection?.failed ?? 0) > 0;
      const chapterSource = job.sourceId ?? result?.sourceId;
      if (
        chapterSource &&
        result?.bookFileId &&
        (!needsReview || (result.preparedUpdate && !result.contentReview?.chapters?.length)) &&
        isChapterDownload(job.kind)
      ) {
        const scope = {
          libraryId: job.libraryId,
          userId: job.userId,
          sourceId: chapterSource,
          restartId: job.kind === 'refresh' ? job.id : job.kind === 'import' ? job.result?.chapterRestartId : undefined,
        };
        if (await this.jobs.renew(job)) await this.runtime.releaseChapters(scope);
      }
      const committed = continuation
        ? await this.jobs.yieldBatch(job, result)
        : await this.jobs.finish(
            job,
            needsReview ? 'review_required' : result?.noChange ? 'no_change' : 'succeeded',
            result,
            needsReview ? (storyReview ?? (job.kind === 'source_batch' ? 'source_batch_review_required' : 'discovery_review_required')) : null,
          );
      this.logger.log(
        `[fanfiction.job] [end] jobId=${job.id} libraryId=${job.libraryId} durationMs=${Date.now() - startedAt} committed=${committed} - job completed`,
      );
    } catch (error) {
      const response = error instanceof HttpException ? error.getResponse() : null;
      const code =
        typeof response === 'object' && response && 'errorCode' in response && typeof response.errorCode === 'string'
          ? response.errorCode
          : job.kind === 'import'
            ? 'import_failed'
            : 'runtime_failed';
      const blocked =
        error instanceof ForbiddenException ||
        [
          'configuration_blocked',
          'authentication_required',
          'adult_confirmation_required',
          'access_denied',
          'fanfiction_net_browser_verification',
          'source_browser_verification',
          'storiesonline_membership_expired',
        ].includes(code);
      if (code === 'chapter_download_yielded' && isChapterDownload(job.kind)) {
        await this.authorized(job);
        const committed = await this.jobs.yieldBatch(job);
        this.logger.log(
          `[fanfiction.job] [end] jobId=${job.id} libraryId=${job.libraryId} durationMs=${Date.now() - startedAt} committed=${committed} - saved chapter progress queued for continuation`,
        );
        return;
      }
      if (
        local &&
        [
          'source_browser_verification',
          'source_browser_unavailable',
          'source_browser_start_failed',
          'source_failed',
          'source_response_invalid',
        ].includes(code)
      ) {
        await this.jobs.finish(job, 'configuration_blocked', null, 'source_browser_verification');
        this.logger.warn(
          `[fanfiction.job] [fail] jobId=${job.id} durationMs=${Date.now() - startedAt} errorClass=LocalFetchError - local update stopped`,
        );
        return;
      }
      if (connection) await this.connections.outcome(connection, job.userId, code);
      await this.jobs.finish(
        job,
        blocked
          ? 'configuration_blocked'
          : [
                'review_required',
                'source_identity_mismatch',
                'source_chapter_reduction',
                'saved_epub_changed',
                'import_source_changed',
                'metadata_review_required',
                'content_review_required',
                'replacement_identity_mismatch',
                'replacement_chapter_reduction',
                'replacement_revision_changed',
                'replacement_upload_missing',
              ].includes(code)
            ? 'review_required'
            : shouldRetryJob(
                  job.kind,
                  job.attempts,
                  code,
                  (code === 'import_failed' || code === 'runtime_failed') &&
                    (controller.signal.aborted || !(error instanceof HttpException) || error.getStatus() >= 500),
                )
              ? 'queued'
              : 'failed',
        null,
        blocked && error instanceof ForbiddenException ? 'access_revoked' : code,
        websiteSite ? { site: websiteSite, connection } : undefined,
      );
      this.logger.warn(
        `[fanfiction.job] [fail] jobId=${job.id} libraryId=${job.libraryId} durationMs=${Date.now() - startedAt} errorClass=${error instanceof ForbiddenException ? 'ForbiddenException' : 'RuntimeError'} errorCode=${code.replace(/[^a-z_]/g, '').slice(0, 80)} - job did not complete`,
      );
    } finally {
      if (local) this.runtime.scribble.release(job.id);
      clearInterval(timer);
    }
  }
}
