import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fanficfareConfig, storageConfig } from '../../config/config';
import { FanficfareRuntimeService } from './fanficfare-runtime.service';

const output = vi.hoisted(() => ({
  response: {} as unknown,
  stderr: '',
  request: {} as Record<string, unknown>,
  exitCode: 0 as number | null,
  signal: undefined as string | undefined,
}));
vi.mock('./download-resources', () => ({ downloadPressure: vi.fn().mockResolvedValue(undefined) }));
vi.mock('node:child_process', async () => {
  const { EventEmitter } = await import('node:events');
  const { PassThrough } = await import('node:stream');
  return {
    spawn: vi.fn(() => {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        kill: vi.fn(),
      });
      const chunks: Buffer[] = [];
      child.stdin.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.stdin.once('finish', () => {
        output.request = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
        if (output.stderr) child.stderr.write(output.stderr);
        child.stdout.write(JSON.stringify(output.response));
        child.emit('close', output.exitCode, output.signal);
      });
      return child;
    }),
  };
});

const cookie = { name: 'session', value: 'private-renewal', domain: 'example.org', path: '/', secure: true, hostOnly: true };
describe('private FanFicFare runtime session output', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  let service: FanficfareRuntimeService;
  let runtimeConfig: { python: string; maxWorkers: number; timeoutMs: number; flaresolverrUrl?: string };
  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, body: { cancel: vi.fn().mockResolvedValue(undefined) } }));
    runtimeConfig = { python: 'controlled-python', maxWorkers: 2, timeoutMs: 1000 };
    const module = await Test.createTestingModule({
      providers: [
        FanficfareRuntimeService,
        { provide: fanficfareConfig.KEY, useValue: runtimeConfig },
        { provide: storageConfig.KEY, useValue: { appDataPath: tmpdir() } },
      ],
    }).compile();
    service = module.get(FanficfareRuntimeService);
    output.response = { ok: true, result: { title: 'Public preview' }, cookies: [cookie] };
    output.stderr = '';
    output.exitCode = 0;
    output.signal = undefined;
  });
  it('defers a download before starting Python when server memory is low', async () => {
    const { downloadPressure } = await import('./download-resources');
    vi.mocked(downloadPressure).mockResolvedValueOnce('download_memory_limit');
    await expect(service.execute({ operation: 'download' }, '/unused')).rejects.toMatchObject({ response: { errorCode: 'download_memory_limit' } });
  });

  it('keeps an incremental update incremental when chapter changes require review', async () => {
    output.response = { ok: true, result: { reviewRequired: 'identity_mismatch' } };
    await expect(
      service.update('update', 'https://example.org/story', { configuration: '', cookies: [] }, async () => {}, vi.fn(), undefined, undefined, true, {
        libraryId: 3,
        userId: 4,
        sourceId: '11111111-1111-4111-8111-111111111111',
      }),
    ).rejects.toThrow();
    expect(output.request).toMatchObject({
      operation: 'update',
      reviewChanges: true,
      chapterDirectory: expect.stringContaining('/3/4/11111111-1111-4111-8111-111111111111/incremental'),
      checkStatePath: expect.stringContaining('/3/4/11111111-1111-4111-8111-111111111111/check.json'),
    });
  });
  it('reopens the exact reviewed candidate without fetching the story again', async () => {
    const scope = { sourceId: randomUUID(), libraryId: 3, userId: 4 };
    const path = join(tmpdir(), randomUUID() + '.epub');
    try {
      await writeFile(path, 'reviewed candidate');
      const sha256 = await service.saveReviewCandidate(scope, path);
      const execute = vi.spyOn(service, 'execute');
      const preview = { title: 'Story' } as import('@bookorbit/types').FanfictionPreview;
      const body = await service.update(
        'update',
        'https://example.org/story',
        { configuration: '', cookies: [] },
        async () => {},
        async (p) => readFile(p, 'utf8'),
        undefined,
        undefined,
        true,
        scope,
        undefined,
        { sha256, preview },
      );
      expect(body).toBe('reviewed candidate');
      expect(execute).not.toHaveBeenCalled();
    } finally {
      await service.releaseChapters(scope);
      await rm(path, { force: true });
    }
  });
  it('streams live progress beyond the final response budget without stopping a long download', async () => {
    output.stderr = ('BOOKORBIT_PROGRESS ' + JSON.stringify({ stage: 'metadata', activity: 'website' }) + '\n').repeat(20000);
    const progress = vi.fn().mockResolvedValue(undefined);
    await expect(service.execute({ operation: 'download' }, '/unused', undefined, undefined, progress)).resolves.toEqual({ title: 'Public preview' });
    expect(progress).toHaveBeenCalled();
    output.response = { ok: true, result: 'x'.repeat(1024 * 1024 + 1) };
    await expect(service.execute({ operation: 'download' }, '/unused')).rejects.toMatchObject({ response: { errorCode: 'runtime_unavailable' } });
  });
  it('records process termination without logging the request or private runtime output', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    output.exitCode = null;
    output.signal = 'SIGKILL';
    await expect(service.execute({ operation: 'download', url: 'https://example.org/private-story' }, '/unused')).rejects.toMatchObject({
      response: { errorCode: 'runtime_unavailable' },
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('reason=process_exit exitCode=none signal=SIGKILL outputBytes='));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-story');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-renewal');
  });
  it.each([false, true])('destroys only its own browser session after a forced worker exit, including cleanup failure=%s', async (cleanupFails) => {
    runtimeConfig.flaresolverrUrl = 'http://solver:8191/v1';
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    if (cleanupFails) vi.mocked(fetch).mockRejectedValue(new Error('private browser diagnostic'));
    output.exitCode = null;
    output.signal = 'SIGKILL';
    await expect(service.execute({ operation: 'download' }, '/unused')).rejects.toMatchObject({ response: { errorCode: 'runtime_unavailable' } });
    expect(output.request.browserSession).toMatch(/^bookorbit-\d{10}-[a-f0-9]{32}$/);
    expect(fetch).toHaveBeenCalledWith(
      new URL(runtimeConfig.flaresolverrUrl),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ cmd: 'sessions.destroy', session: output.request.browserSession }),
      }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private browser diagnostic');
  });
  it('accepts an already-closed session without logging a false cleanup failure', async () => {
    runtimeConfig.flaresolverrUrl = 'http://solver:8191/v1';
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ status: 'error', message: "Error: The session doesn't exist." }), { status: 500 }),
    );
    await service.execute({ operation: 'download' }, '/unused');
    expect(warn).not.toHaveBeenCalled();
  });
  it.each(['input.epub', 'output.epub'])('validates and consumes the runtime %s result', async (path) => {
    const preview = {
      canonicalUrl: 'https://example.org/story',
      site: 'example.org',
      title: 'Story',
      authors: [],
      description: '',
      chapterCount: 1,
      wordCount: 100,
      status: 'Completed',
      tags: [],
    };
    output.response = { ok: true, result: { output: path, preview } };
    const consume = vi.fn().mockResolvedValue('verified');
    await expect(service.update('update', preview.canonicalUrl, { configuration: '', cookies: [] }, async () => {}, consume)).resolves.toBe(
      'verified',
    );
    expect(consume).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`/${path.replace('.', '\\.')}$`)), preview);
  });
  it('rejects arbitrary runtime output paths', async () => {
    output.response = { ok: true, result: { output: '../private.epub', preview: {} } };
    const consume = vi.fn();
    await expect(service.update('update', 'https://example.org/story', { configuration: '', cookies: [] }, async () => {}, consume)).rejects.toThrow(
      'Invalid FanFicFare update response',
    );
    expect(consume).not.toHaveBeenCalled();
  });
  it('stops publication and explains a protected chapter conflict', async () => {
    output.response = { ok: false, code: 'chapter_lock_conflict', errorClass: 'ChapterLockConflict' };
    const consume = vi.fn();
    await expect(
      service.update('refresh', 'https://example.org/story', { configuration: '', cookies: [] }, async () => {}, consume),
    ).rejects.toMatchObject({
      response: {
        errorCode: 'chapter_lock_conflict',
        message: 'The website changed protected content. Review the locked chapter before updating.',
      },
    });
    expect(consume).not.toHaveBeenCalled();
  });
  it.each([false, true])('binds a verified scan to the retained EPUB only when noChange=%s', async (noChange) => {
    const scope = { libraryId: 3, userId: 4, sourceId: randomUUID() };
    const root = join(tmpdir(), 'fanfiction', 'chapters', '3', '4', scope.sourceId);
    const statePath = join(root, 'check.json');
    const digest = (value: string) => createHash('sha256').update(value).digest('hex');
    const preview = {
      canonicalUrl: 'https://example.org/story',
      site: 'example.org',
      title: 'Story',
      authors: [],
      description: '',
      chapterCount: 1,
      wordCount: 100,
      status: 'Completed',
      tags: [],
    };
    output.response = { ok: true, result: { output: 'output.epub', preview } };
    try {
      await service.update(
        'update',
        preview.canonicalUrl,
        { configuration: '', cookies: [] },
        async (input) => {
          await writeFile(input, 'installed ZIP');
          await writeFile(join(dirname(input), 'output.epub'), 'new ZIP with different timestamps');
          await mkdir(root, { recursive: true });
          await writeFile(
            statePath,
            JSON.stringify({ epubHash: digest('new ZIP with different timestamps'), fingerprint: 'source', verifiedAt: 123 }),
          );
        },
        () => Promise.resolve({ noChange }),
        undefined,
        undefined,
        false,
        scope,
      );
      expect(JSON.parse(await readFile(statePath, 'utf8'))).toEqual({
        epubHash: digest(noChange ? 'installed ZIP' : 'new ZIP with different timestamps'),
        fingerprint: 'source',
        verifiedAt: 123,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('accepts a large personal rulebook while keeping input bounded', async () => {
    const rules = Array.from({ length: 6000 }, (_, index) => ({
      source: null,
      field: 'tags',
      value: `Source label ${index}`,
      targets: [{ field: 'tags', name: 'Approved canonical tag' }],
    }));
    await service.execute({ operation: 'preview', tagMatching: { version: 1, rules } }, '/unused');
    expect(output.request.tagMatching).toMatchObject({ version: 1, rules: expect.any(Array) });
    await expect(service.execute({ operation: 'validate', configuration: 'x'.repeat(8 * 1024 * 1024) }, '/unused')).rejects.toThrow('input limit');
  });
  it('passes the operator solver endpoint and allows browser download deadlines while retaining the direct request timeout', async () => {
    runtimeConfig.flaresolverrUrl = 'http://solver:8191/v1';
    await service.execute({ operation: 'download', url: 'https://www.scribblehub.com/series/123/story/' }, '/unused');
    expect(output.request).toMatchObject({ flaresolverrUrl: 'http://solver:8191/v1', timeoutSeconds: 1, browserTimeoutSeconds: 7200 });
    await service.execute({ operation: 'download', url: 'https://example.org/story' }, '/unused');
    expect(output.request).toMatchObject({ timeoutSeconds: 1, browserTimeoutSeconds: 7200 });
    await service.execute({ operation: 'merge' }, '/unused');
    expect(output.request.timeoutSeconds).toBe(1);
  });
  it('extends the Python deadline only for the update attached to the local device', async () => {
    service.scribble.reserve({ jobId: 'paired', userId: 1, libraryId: 1, lease: 'lease', expires: Date.now() + 150000 });
    const url = 'https://www.scribblehub.com/series/123/story/';
    await service.execute({ operation: 'update', url, checkpointJobId: 'other' }, '/unused');
    expect(output.request).toMatchObject({ localScribble: false, timeoutSeconds: 1 });
    await service.execute({ operation: 'update', url, checkpointJobId: 'paired' }, '/unused');
    expect(output.request).toMatchObject({ localScribble: true, timeoutSeconds: 7200, browserTimeoutSeconds: 7200 });
  });
  it('allows paced Royal Road downloads without a configured proxy', async () => {
    await service.execute({ operation: 'download', url: 'https://www.royalroad.com/fiction/123/story/' }, '/unused');
    expect(output.request).toMatchObject({ timeoutSeconds: 1, browserTimeoutSeconds: 7200 });
  });
  it.each([
    ['identity_mismatch', 'source_identity_mismatch'],
    ['chapter_reduction', 'source_chapter_reduction'],
  ])('retains the actionable reason for %s without publishing', async (reason, errorCode) => {
    output.response = { ok: true, result: { reviewRequired: reason } };
    const consume = vi.fn();
    await expect(
      service.update('update', 'https://example.org/story', { configuration: '', cookies: [] }, async () => {}, consume),
    ).rejects.toMatchObject({ response: { errorCode } });
    expect(consume).not.toHaveBeenCalled();
  });
  it('awaits private persistence and returns only public result fields', async () => {
    let persisted = false;
    const saveCookies = vi.fn(async () => {
      await Promise.resolve();
      persisted = true;
    });
    const result = await service.execute({ operation: 'preview' }, '/unused', undefined, saveCookies);
    expect(persisted).toBe(true);
    expect(saveCookies).toHaveBeenCalledWith([cookie]);
    expect(result).toEqual({ title: 'Public preview' });
    expect(JSON.stringify(result)).not.toContain('private-renewal');
  });
  it('keeps website catalog and credential edits available when every download worker is occupied', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const downloads = [1, 2].map(() => service.execute({ operation: 'download' }, '/unused', undefined, () => gate));
    try {
      await expect(service.execute({ operation: 'download' }, '/unused')).rejects.toThrow('busy');
      await expect(service.execute({ operation: 'sites' }, '/unused')).resolves.toEqual({ title: 'Public preview' });
      await expect(service.execute({ operation: 'merge' }, '/unused')).resolves.toEqual({ title: 'Public preview' });
      await expect(service.execute({ operation: 'download' }, '/unused')).rejects.toThrow('busy');
    } finally {
      release();
      await Promise.all(downloads);
    }
  });

  it('queues local requests and continues after a failed request', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = service.execute({ operation: 'merge' }, '/unused', undefined, async () => {
      await gate;
      throw new Error('save failed');
    });
    const failure = expect(first).rejects.toThrow('save failed');
    let completed = false;
    const second = service.execute({ operation: 'sites' }, '/unused').then(() => {
      completed = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(completed).toBe(false);
    release();
    await failure;
    await second;
    expect(completed).toBe(true);
  });
  it('blocks publication when cookie persistence fails', async () => {
    const saveCookies = vi.fn(() => Promise.reject(new Error('Encrypted storage unavailable')));
    await expect(service.execute({ operation: 'preview' }, '/unused', undefined, saveCookies)).rejects.toThrow('Encrypted storage unavailable');
  });
  it('does not pass malformed cookie output to storage', async () => {
    output.response = { ok: true, result: {}, cookies: [{ ...cookie, value: 'injected\r\nheader' }] };
    const saveCookies = vi.fn();
    await expect(service.execute({ operation: 'preview' }, '/unused', undefined, saveCookies)).rejects.toThrow('Invalid runtime cookie');
    expect(saveCookies).not.toHaveBeenCalled();
  });
  it('does not retain a jar from failed or cancelled operations', async () => {
    const saveCookies = vi.fn();
    output.response = { ok: false, code: 'authentication_required', cookies: [cookie] };
    await expect(service.execute({ operation: 'preview' }, '/unused', undefined, saveCookies)).rejects.toThrow('could not complete');
    await expect(service.execute({ operation: 'preview' }, '/unused', AbortSignal.abort(), saveCookies)).rejects.toThrow('cancelled');
    expect(saveCookies).not.toHaveBeenCalled();
  });
  it('preserves the actual failure code and logs bounded diagnostics without private output', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    output.response = {
      ok: false,
      code: 'download_limit',
      httpStatus: 429,
      errorClass: 'DownloadLimitError',
      errorLocation: 'safe_transport.py:240:read_body\n',
      message: 'private-secret',
      cookies: [cookie],
    };
    await expect(service.execute({ operation: 'download' }, '/unused')).rejects.toMatchObject({
      response: { errorCode: 'download_limit' },
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('errorClass=DownloadLimitError errorCode=download_limit location=safe_transport.py:240:read_body httpStatus=429'),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-secret');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-renewal');
  });
});
