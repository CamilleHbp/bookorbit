import { ConflictException } from '@nestjs/common';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, it, expect } from 'vitest';
import { ScribbleRelay } from './scribble-relay';

describe('ScribbleHub device leases', () => {
  it('binds one job to one device and rejects stale replies', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'scribble-'));
    const relay = new ScribbleRelay();
    const claim = { userId: 1, libraryId: 2, jobId: 'job', lease: 'lease', expires: Date.now() + 10000 };
    const controller = new AbortController();
    try {
      relay.reserve(claim);
      expect(() => relay.reserve(claim)).toThrow(ConflictException);
      expect(relay.attach('other', directory)).toBe(false);
      expect(relay.attach('job', directory, controller.signal)).toBe(true);
      const task = { id: 'a'.repeat(32), kind: 'series', work: '123', path: '/series/123/story/' };
      await writeFile(join(directory, 'pending.json'), JSON.stringify(task));
      for (const [user, library, lease] of [
        [2, 2, 'lease'],
        [1, 3, 'lease'],
        [1, 2, 'other'],
      ] as const)
        expect(await relay.exchange(user, library, lease)).toEqual({ state: 'done' });
      expect(await relay.exchange(1, 2, 'lease')).toEqual({ state: 'fetch', task });
      await expect(relay.exchange(1, 2, 'lease', '../other', 'html')).rejects.toThrow(ConflictException);
      expect(await relay.exchange(1, 2, 'lease', task.id, 'html')).toEqual({ state: 'accepted' });
      expect(await readFile(join(directory, task.id + '.reply'), 'utf8')).toBe('html');
      controller.abort();
      expect(await relay.exchange(1, 2, 'lease', task.id, 'later')).toEqual({ state: 'done' });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
  it('releases expired claims without disturbing a later batch', () => {
    const relay = new ScribbleRelay();
    const claim = { userId: 1, libraryId: 2, jobId: 'job', lease: 'lease', expires: 0 };
    relay.reserve(claim);
    expect(relay.current).toBeUndefined();
    relay.reserve({ ...claim, jobId: 'next', expires: Date.now() + 10000 });
    relay.release('job');
    expect(relay.current?.jobId).toBe('next');
  });
});
