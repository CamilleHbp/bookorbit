import { Injectable, Inject, ForbiddenException, ConflictException } from '@nestjs/common';
import { and, eq, asc, desc, sql, inArray, gte, lte } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { randomUUID } from 'node:crypto';
import type { RequestUser } from '../../common/types/request-user';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { FanfictionAccessService } from './fanfiction-access.service';
import { FanfictionJobService } from './fanfiction-job.service';
import { FanficfareRuntimeService } from './fanficfare-runtime.service';

const sources = schema.fanfictionSources;
const jobs = schema.fanfictionJobs;

@Injectable()
export class ScribbleService {
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly access: FanfictionAccessService,
    private readonly jobsService: FanfictionJobService,
    private readonly runtime: FanficfareRuntimeService,
  ) {}
  async poll(user: RequestUser, libraryId: number, start: boolean) {
    await this.access.administer(user, libraryId);
    const relay = this.runtime.scribble;
    if (relay.current) return { state: 'busy' };
    const scope = and(
      eq(sources.libraryId, libraryId),
      eq(sources.maintainerUserId, user.id),
      eq(sources.site, 'scribblehub.com'),
      eq(sources.updatesEnabled, true),
      eq(sources.metadataReviewPending, false),
    );
    return this.db.transaction(async (tx) => {
      if (start) await tx.execute(sql`select pg_advisory_xact_lock(184719, 1)`);
      if (relay.current) return { state: 'busy' };
      const [source] = await tx
        .select()
        .from(sources)
        .where(
          and(
            scope,
            eq(sources.state, 'configuration_blocked'),
            eq(sources.attentionCode, 'source_browser_verification'),
            sql`not exists (select 1 from fanfiction_jobs j where j.source_id=${sources.id} and j.user_id=${user.id} and j.state in ('queued','running'))`,
          ),
        )
        .orderBy(asc(sources.updatedAt))
        .limit(1);
      const [retry] = source
        ? []
        : await tx
            .select({ id: jobs.id })
            .from(jobs)
            .innerJoin(sources, eq(jobs.sourceId, sources.id))
            .where(
              and(
                scope,
                eq(sources.state, 'active'),
                eq(jobs.libraryId, libraryId),
                eq(jobs.userId, user.id),
                eq(jobs.site, 'scribblehub.com'),
                eq(jobs.kind, 'update'),
                eq(jobs.state, 'queued'),
                eq(jobs.cancellationRequested, false),
                eq(jobs.sourceVersion, sources.version),
                eq(jobs.tokenVersion, user.tokenVersion),
                lte(jobs.runAfter, sql`now() + interval '90 seconds'`),
                and(
                  gte(jobs.attempts, 3),
                  inArray(jobs.errorCode, [
                    'source_browser_start_failed',
                    'source_browser_unavailable',
                    'source_connection_failed',
                    'source_dns_failed',
                    'source_unavailable',
                  ]),
                ),
              ),
            )
            .orderBy(asc(jobs.runAfter))
            .limit(1);
      if (!source && !retry) return { state: 'idle' };
      if (!start) {
        const connections = schema.fanfictionConnections;
        const [profile] = await tx
          .select({ id: connections.id })
          .from(connections)
          .where(and(eq(connections.userId, user.id), eq(connections.site, 'scribblehub.com')))
          .limit(1);
        return { state: 'pending', signIn: !!profile };
      }
      let job = retry;
      if (source) {
        // Chapter checkpoints belong to a job. Only resume a matching, unfinished download.
        const [last] = await tx
          .select()
          .from(jobs)
          .where(and(eq(jobs.libraryId, libraryId), eq(jobs.userId, user.id), eq(jobs.sourceId, source.id)))
          .orderBy(desc(jobs.createdAt), desc(jobs.id))
          .limit(1)
          .for('update');
        const resumable =
          last?.kind === 'update' &&
          last.state === 'configuration_blocked' &&
          last.errorCode === 'source_browser_verification' &&
          last.sourceVersion === source.version &&
          last.tokenVersion === user.tokenVersion &&
          !last.cancellationRequested &&
          last.expectedRevisionId &&
          last.result?.progress &&
          Object.keys(last.result).every((key) => key === 'progress');
        job = resumable
          ? await this.jobsService.retry(libraryId, last.id, user, tx)
          : await this.jobsService.updateStory(source, 'update', randomUUID(), user, false, undefined, tx);
      }
      if (!job) throw new ConflictException();
      const lease = randomUUID();
      relay.reserve({ jobId: job.id, userId: user.id, libraryId, lease, expires: Date.now() + 150_000 });
      return { state: 'claimed', lease };
    });
  }
  async exchange(user: RequestUser, libraryId: number, lease: string, id?: string, html?: string) {
    const relay = this.runtime.scribble;
    const claim = relay.current;
    if (!claim || claim.lease !== lease) return { state: 'done' };
    if (claim.userId !== user.id || claim.libraryId !== libraryId) throw new ForbiddenException();
    await this.access.administer(user, libraryId);
    return relay.exchange(user.id, libraryId, lease, id, html);
  }
}
