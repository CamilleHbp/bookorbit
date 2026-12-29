import { ConflictException } from '@nestjs/common';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

export interface LocalClaim {
  jobId: string;
  userId: number;
  libraryId: number;
  lease: string;
  expires: number;
  workspace?: string;
  signal?: AbortSignal;
}

// Only the process running the download can serve its private workspace.
export class ScribbleRelay {
  private claim?: LocalClaim;
  get current() {
    if (this.claim && (this.claim.signal?.aborted || Date.now() >= this.claim.expires)) this.claim = undefined;
    return this.claim;
  }
  reserve(claim: LocalClaim) {
    if (this.current) throw new ConflictException('Another local update is running');
    this.claim = claim;
  }
  release(jobId: string) {
    if (this.claim?.jobId === jobId) this.claim = undefined;
  }
  attach(jobId: string, workspace: string, signal?: AbortSignal) {
    const current = this.current;
    if (!current || current.jobId !== jobId) return false;
    current.workspace = workspace;
    current.signal = signal;
    return true;
  }
  async exchange(userId: number, libraryId: number, lease: string, id?: string, html?: string) {
    const current = this.current;
    if (!current || current.userId !== userId || current.libraryId !== libraryId || current.lease !== lease) return { state: 'done' };
    const directory = current.workspace;
    if (!directory) return { state: 'waiting' };
    current.expires = Date.now() + 150_000;
    try {
      const task = JSON.parse(await readFile(join(directory, 'pending.json'), 'utf8'));
      if (current !== this.current || directory !== current.workspace) return { state: 'done' };
      if (id === undefined) return { state: 'fetch', task };
      if (!/^[a-f0-9]{32}$/.test(id) || task.id !== id || html === undefined) throw new ConflictException('Local request expired');
      const path = join(directory, id + '.reply');
      await writeFile(path + '.tmp', html, { flag: 'wx', mode: 0o600 });
      await rename(path + '.tmp', path);
      return { state: 'accepted' };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'waiting' };
      throw error;
    }
  }
}
