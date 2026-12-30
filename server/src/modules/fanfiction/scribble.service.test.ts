import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../common/types/request-user';
import { DB } from '../../db';
import { FanfictionAccessService } from './fanfiction-access.service';
import { FanfictionJobService } from './fanfiction-job.service';
import { FanficfareRuntimeService } from './fanficfare-runtime.service';
import { ScribbleService } from './scribble.service';

describe('ScribbleHub local update recovery', () => {
  it.each([
    [{}, true],
    [{ sourceVersion: 4 }, false],
    [{ tokenVersion: 7 }, false],
    [{ state: 'succeeded' }, false],
    [{ result: { progress: {}, contentReview: {} } }, false],
    [{ expectedRevisionId: null }, false],
    [{ cancellationRequested: true }, false],
  ] as const)('checks the last job before reusing its saved chapters (%j)', async (change, resume) => {
    const last = {
      id: 'old',
      kind: 'update',
      state: 'configuration_blocked',
      errorCode: 'source_browser_verification',
      sourceVersion: 5,
      tokenVersion: 6,
      expectedRevisionId: 'revision',
      result: { progress: { completedChapters: 707 } },
      ...change,
    };
    const user = { id: 1, tokenVersion: 6 } as RequestUser;
    const source = { id: 'source', version: 5 };
    const query = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValueOnce([source]).mockReturnThis(),
      for: vi.fn().mockResolvedValue([last]),
    };
    const tx = { execute: vi.fn(), select: vi.fn().mockReturnValue(query) };
    const jobs = { retry: vi.fn().mockResolvedValue({ id: 'old' }), updateStory: vi.fn().mockResolvedValue({ id: 'new' }) };
    const reserve = vi.fn();
    const module = await Test.createTestingModule({
      providers: [
        ScribbleService,
        { provide: DB, useValue: { transaction: (run: (db: typeof tx) => unknown) => run(tx) } },
        { provide: FanfictionAccessService, useValue: { administer: vi.fn() } },
        { provide: FanfictionJobService, useValue: jobs },
        { provide: FanficfareRuntimeService, useValue: { scribble: { reserve } } },
      ],
    }).compile();
    try {
      await module.get(ScribbleService).poll(user, 2, true);
      expect(reserve).toHaveBeenCalledWith(expect.objectContaining({ jobId: resume ? 'old' : 'new', libraryId: 2, userId: 1 }));
      if (resume) expect(jobs.retry).toHaveBeenCalledWith(2, 'old', user, tx);
      else expect(jobs.retry).not.toHaveBeenCalled();
    } finally {
      await module.close();
    }
  });
});
