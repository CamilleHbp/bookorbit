import { ScribbleRelay } from './scribble-relay';
import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type {
  FanficfareRuntimeHealth,
  FanficfareSiteCatalog,
  FanfictionPreview,
  FanfictionConnectionDocument,
  FanfictionRecognizedUrl,
} from '@bookorbit/types';
import { downloadPressure } from './download-resources';
import { promisify } from 'node:util';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, opendir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fanficfareConfig, storageConfig } from '../../config/config';
import { validateFanfictionPreview } from './fanfiction-preview';
import { validateRuntimeCookies, type FanfictionCookieSink } from './fanfiction-cookies';
import { FanfictionRuntimeProgress, type FanfictionProgressSink } from './fanfiction-runtime-progress';

export type ChapterScope = { libraryId: number; userId: number; sourceId: string; restartId?: string; jobId?: string };

type RuntimeRequest = {
  operation:
    'health' | 'sites' | 'recognize' | 'validate' | 'merge' | 'preview' | 'download' | 'update' | 'refresh' | 'retain_chapters' | 'preserve_edition';
  selectedPaths?: Record<string, string>;
  websiteChapters?: string[];
  recheckChapterUrls?: string[];
  preserveInstalledEdition?: boolean;
  urls?: string[];
  url?: string;
  configuration?: string;
  cookies?: FanfictionConnectionDocument['cookies'];
  tagRules?: FanfictionConnectionDocument['tagRules'];
  previous?: string;
  edits?: { section?: string; username?: string; password?: string; isAdult?: boolean };
  redact?: boolean;
  reviewChanges?: boolean;
  chapterDirectory?: string;
  checkpointJobId?: string;
  checkStatePath?: string;
};
type RuntimeResponse =
  { ok: true; result: unknown; cookies?: unknown } | { ok: false; code: string; errorClass: string; errorLocation?: string; httpStatus?: number };

@Injectable()
export class FanficfareRuntimeService {
  readonly scribble = new ScribbleRelay();
  private readonly logger = new Logger(FanficfareRuntimeService.name);
  // Recognition depends only on the pinned adapters. Cache successful URL lookups
  // so repeated legacy-library checks do not repeatedly start Python for the same batch.
  private readonly recognized = new Map<string, FanfictionRecognizedUrl>();
  private active = 0;
  private nextWorkspaceSweep = 0;
  private controlPending = 0;
  private controlTail: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(fanficfareConfig.KEY) private readonly config: ConfigType<typeof fanficfareConfig>,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
  ) {}

  async validateUpdate(path: string, signal?: AbortSignal): Promise<void> {
    if (!this.config.epubcheck) return;
    try {
      await promisify(execFile)('java', ['-Xmx512m', '-XX:ActiveProcessorCount=2', '-jar', this.config.epubcheck, path, '--quiet', '--error'], {
        signal,
        timeout: 120000,
        maxBuffer: 64 * 1024,
      });
    } catch (error) {
      signal?.throwIfAborted();
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ServiceUnavailableException('EPUBCheck is unavailable');
      throw new BadRequestException({ message: 'The updated EPUB failed validation. The saved edition was kept.', errorCode: 'invalid_epub' });
    }
  }

  async health(): Promise<FanficfareRuntimeHealth> {
    try {
      const result = (await this.temporary({ operation: 'health' })) as FanficfareRuntimeHealth;
      if (result.version !== '4.63.4' || result.protocolVersion !== 1 || result.ready !== true) throw new ServiceUnavailableException();
      return result;
    } catch {
      return { version: null, protocolVersion: 1, ready: false, errorCode: 'runtime_unavailable' };
    }
  }

  async sites(): Promise<FanficfareSiteCatalog> {
    const result = (await this.temporary({ operation: 'sites' })) as FanficfareSiteCatalog;
    if (!Array.isArray(result.sites) || result.sites.length > 2000) throw new ServiceUnavailableException('Invalid runtime site catalog');
    return result;
  }

  async validateConfiguration(configuration: string): Promise<void> {
    await this.temporary({ operation: 'validate', configuration });
  }

  async recognize(urls: string[], signal?: AbortSignal): Promise<FanfictionRecognizedUrl[]> {
    if (!urls.length || urls.length > 100 || urls.some((url) => typeof url !== 'string' || url.length > 4096))
      throw new BadRequestException('URL recognition requires a bounded batch');
    signal?.throwIfAborted();
    const found = new Map<string, FanfictionRecognizedUrl>();
    for (const url of urls) {
      const cached = this.recognized.get(url);
      if (cached) found.set(url, cached);
    }
    const missing = [...new Set(urls.filter((url) => !found.has(url)))];
    if (missing.length) {
      for (const item of await this.recognizeBatch(missing, signal)) {
        found.set(item.url, item);
        if (item.recognized) this.recognized.set(item.url, item);
      }
      while (this.recognized.size > 4096) this.recognized.delete(this.recognized.keys().next().value!);
    }
    return urls.map((url) => found.get(url)!);
  }

  private async recognizeBatch(urls: string[], signal?: AbortSignal): Promise<FanfictionRecognizedUrl[]> {
    const result = await this.temporary({ operation: 'recognize', urls }, signal);
    if (!Array.isArray(result) || result.length !== urls.length) throw new ServiceUnavailableException('Invalid URL recognition response');
    return result.map((item: unknown, index) => {
      if (!item || typeof item !== 'object' || !('url' in item) || item.url !== urls[index] || !('recognized' in item))
        throw new ServiceUnavailableException('Invalid URL recognition identity');
      if (item.recognized === false && 'reason' in item && ['unsupported', 'unsafe', 'access_required'].includes(String(item.reason)))
        return { url: urls[index], recognized: false, reason: item.reason } as FanfictionRecognizedUrl;
      if (
        item.recognized !== true ||
        !('canonicalUrl' in item) ||
        typeof item.canonicalUrl !== 'string' ||
        item.canonicalUrl.length > 4096 ||
        !('site' in item) ||
        typeof item.site !== 'string' ||
        !item.site ||
        item.site.length > 255
      )
        throw new ServiceUnavailableException('Invalid recognized story identity');
      let canonical: URL;
      try {
        canonical = new URL(item.canonicalUrl);
      } catch {
        throw new ServiceUnavailableException('Invalid canonical URL');
      }
      if (canonical.protocol !== 'https:' || canonical.username || canonical.password || (canonical.port && canonical.port !== '443'))
        throw new ServiceUnavailableException('Unsafe canonical URL');
      canonical.hash = '';
      const identityUrl = 'identityUrl' in item ? item.identityUrl : undefined;
      if (identityUrl !== undefined && (typeof identityUrl !== 'string' || !identityUrl || identityUrl.length > 4096))
        throw new ServiceUnavailableException('Invalid adapter story identity');
      return {
        url: urls[index],
        recognized: true,
        canonicalUrl: canonical.href,
        site: item.site,
        ...(typeof identityUrl === 'string' && { identityUrl }),
      };
    });
  }

  async mergeConfiguration(previous: string, configuration?: string, edits?: RuntimeRequest['edits'], redact = false): Promise<string> {
    const result = (await this.temporary({ operation: 'merge', previous, configuration, edits, redact })) as { configuration: string };
    if (typeof result.configuration !== 'string' || Buffer.byteLength(result.configuration) > 65536)
      throw new ServiceUnavailableException('Invalid configuration response');
    return result.configuration;
  }

  async preview(
    url: string,
    document: FanfictionConnectionDocument,
    signal?: AbortSignal,
    saveCookies?: FanfictionCookieSink,
  ): Promise<FanfictionPreview> {
    return validateFanfictionPreview(await this.temporary({ operation: 'preview', url, ...document }, signal, saveCookies));
  }

  private chapterDirectory(scope?: ChapterScope) {
    if (!scope) return undefined;
    const { libraryId, userId, sourceId, restartId } = scope;
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if (
      !Number.isSafeInteger(libraryId) ||
      libraryId < 1 ||
      !Number.isSafeInteger(userId) ||
      userId < 1 ||
      !uuid.test(sourceId) ||
      (restartId && !uuid.test(restartId))
    )
      throw new BadRequestException('Invalid story download identity');
    return join(this.storage.appDataPath, 'fanfiction', 'chapters', String(libraryId), String(userId), sourceId, restartId ?? 'incremental');
  }

  async releaseChapters(scope: ChapterScope) {
    try {
      await rm(this.chapterDirectory(scope)!, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      this.logger.warn(
        `[fanfiction.chapter_cleanup] [fail] libraryId=${scope.libraryId} sourceId=${scope.sourceId} - saved chapter cleanup deferred`,
      );
    }
  }

  async download<T>(
    url: string,
    document: FanfictionConnectionDocument,
    consume: (path: string, preview: FanfictionPreview) => Promise<T>,
    signal?: AbortSignal,
    saveCookies?: FanfictionCookieSink,
    reportProgress?: FanfictionProgressSink,
    scope?: ChapterScope,
  ): Promise<T> {
    return this.workspace(async (directory) => {
      const result = (await this.execute(
        {
          operation: 'download',
          url,
          ...document,
          chapterDirectory: this.chapterDirectory(scope),
          checkStatePath: scope ? join(this.chapterDirectory(scope)!, '..', 'check.json') : undefined,
        },
        directory,
        signal,
        saveCookies,
        reportProgress,
      )) as {
        output?: string;
        preview?: FanfictionPreview;
      };
      if (result.output !== 'output.epub' || !result.preview) throw new ServiceUnavailableException('Invalid FanFicFare download response');
      return consume(join(directory, 'output.epub'), validateFanfictionPreview(result.preview));
    });
  }

  private async hashFile(path: string) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex');
  }

  async saveReviewCandidate(scope: ChapterScope, path: string) {
    const directory = this.chapterDirectory(scope)!;
    const sha256 = await this.hashFile(path);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = join(directory, randomUUID() + '.tmp');
    try {
      await copyFile(path, temporary);
      await rename(temporary, join(directory, 'review-' + sha256 + '.epub'));
    } finally {
      await rm(temporary, { force: true });
    }
    return sha256;
  }

  async update<T>(
    operation: 'update' | 'refresh',
    url: string,
    document: FanfictionConnectionDocument,
    prepare: (inputPath: string) => Promise<void>,
    consume: (path: string, preview: FanfictionPreview, unchangedEdition?: boolean, savedEditionPreserved?: boolean) => Promise<T>,
    signal?: AbortSignal,
    saveCookies?: FanfictionCookieSink,
    reviewChanges = false,
    scope?: ChapterScope,
    reportProgress?: FanfictionProgressSink,
    candidate?: { sha256: string; preview: FanfictionPreview },
    recheckChapterUrls?: string[],
  ): Promise<T> {
    return this.workspace(async (directory) => {
      await prepare(join(directory, 'input.epub'));
      if (scope && candidate && /^[a-f0-9]{64}$/.test(candidate.sha256)) {
        const output = join(directory, 'output.epub');
        const cached = join(this.chapterDirectory(scope)!, 'review-' + candidate.sha256 + '.epub');
        let restored = false;
        try {
          await copyFile(cached, output);
          restored = (await this.hashFile(output)) === candidate.sha256;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        if (restored) return consume(output, candidate.preview);
        await rm(output, { force: true });
      }
      const result = (await this.execute(
        {
          operation,
          url,
          ...document,
          reviewChanges,
          recheckChapterUrls,
          preserveInstalledEdition: !!scope,
          checkpointJobId: scope?.jobId,
          chapterDirectory: this.chapterDirectory(scope),
          checkStatePath: scope ? join(this.chapterDirectory(scope)!, '..', 'check.json') : undefined,
        },
        directory,
        signal,
        saveCookies,
        reportProgress,
      )) as {
        output?: string;
        unchangedEdition?: boolean;
        savedEditionPreserved?: boolean;
        reviewRequired?: string;
        preview?: FanfictionPreview;
      };
      if (result.reviewRequired)
        throw new BadRequestException({
          message:
            result.reviewRequired === 'chapter_reduction'
              ? 'The website has fewer chapters than the saved EPUB'
              : 'The saved EPUB points to a different story',
          errorCode: result.reviewRequired === 'chapter_reduction' ? 'source_chapter_reduction' : 'source_identity_mismatch',
        });
      if (!['output.epub', 'input.epub'].includes(result.output ?? '') || !result.preview)
        throw new ServiceUnavailableException('Invalid FanFicFare update response');
      const output = join(directory, result.output!);
      const preview = validateFanfictionPreview(result.preview);
      const consumed =
        result.output === 'input.epub' && result.unchangedEdition === true
          ? await consume(output, preview, true)
          : result.output === 'output.epub' && result.savedEditionPreserved === true
            ? await consume(output, preview, false, true)
            : await consume(output, preview);
      if (
        scope &&
        result.output === 'output.epub' &&
        consumed &&
        typeof consumed === 'object' &&
        'noChange' in consumed &&
        consumed.noChange === true
      )
        await this.confirmUnchanged(scope, directory);
      return consumed;
    });
  }

  private async confirmUnchanged(scope: ChapterScope, directory: string) {
    const startedAt = Date.now();
    const path = join(this.chapterDirectory(scope)!, '..', 'check.json');
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      const [inputHash, outputHash] = await Promise.all([
        this.hashFile(join(directory, 'input.epub')),
        this.hashFile(join(directory, 'output.epub')),
      ]);
      const state = JSON.parse(await readFile(path, 'utf8')) as { epubHash?: string };
      if (state.epubHash !== outputHash) return;
      // Semantic equality can leave the original ZIP installed. Bind the verified
      // source snapshot to those exact bytes rather than the discarded new ZIP.
      await writeFile(temporary, JSON.stringify({ ...state, epubHash: inputHash }), { flag: 'wx', mode: 0o600 });
      await rename(temporary, path);
    } catch {
      this.logger.warn(
        `[fanfiction.check_cache] [fail] libraryId=${scope.libraryId} sourceId=${scope.sourceId} durationMs=${Date.now() - startedAt} errorClass=CacheStateError - source verification cache will be rebuilt`,
      );
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async execute(
    request: RuntimeRequest,
    workspace: string,
    signal?: AbortSignal,
    saveCookies?: FanfictionCookieSink,
    reportProgress?: FanfictionProgressSink,
  ): Promise<unknown> {
    // Local catalog/configuration work must remain available while downloads run.
    const control = ['health', 'sites', 'validate', 'merge', 'recognize'].includes(request.operation);
    if (!control) return this.executeWorker(request, workspace, signal, saveCookies, reportProgress);
    if (this.controlPending >= 32) throw new ServiceUnavailableException('Too many website settings requests; try again shortly');
    this.controlPending++;
    const result = this.controlTail.then(() => this.executeWorker(request, workspace, signal, saveCookies, reportProgress, true));
    this.controlTail = result.catch(() => {});
    try {
      return await result;
    } finally {
      this.controlPending--;
    }
  }

  private async executeWorker(
    request: RuntimeRequest,
    workspace: string,
    signal?: AbortSignal,
    saveCookies?: FanfictionCookieSink,
    reportProgress?: FanfictionProgressSink,
    control = false,
  ): Promise<unknown> {
    if (!control && this.active >= this.config.maxWorkers) throw new ServiceUnavailableException('FanFicFare runtime is busy');
    if (signal?.aborted) throw new ServiceUnavailableException('FanFicFare operation cancelled');
    const localScribble =
      request.operation === 'update' && !!request.checkpointJobId && this.scribble.attach(request.checkpointJobId, workspace, signal);
    const browserDownload =
      ['download', 'update', 'refresh'].includes(request.operation) &&
      (localScribble || this.config.flaresolverrUrl || /^https:\/\/(?:www\.)?royalroad\.com\//.test(request.url ?? ''));
    const timeoutMs = control
      ? Math.min(this.config.timeoutMs, request.operation === 'recognize' ? 60_000 : 5000)
      : browserDownload
        ? 7_200_000
        : this.config.timeoutMs;
    const browserSession =
      !localScribble && !control && this.config.flaresolverrUrl
        ? `bookorbit-${Math.floor(Date.now() / 1000)}-${randomUUID().replaceAll('-', '')}`
        : undefined;
    const input = JSON.stringify({
      ...request,
      localScribble,
      timeoutSeconds: Math.ceil((control || localScribble ? timeoutMs : this.config.timeoutMs) / 1000),
      ...(browserDownload ? { browserTimeoutSeconds: 7200 } : {}),
      ...(this.config.flaresolverrUrl ? { flaresolverrUrl: this.config.flaresolverrUrl } : {}),
      ...(browserSession ? { browserSession } : {}),
    });
    if (Buffer.byteLength(input) > 8 * 1024 * 1024) throw new BadRequestException('FanFicFare input limit exceeded');
    if (!control) this.active++;
    const startedAt = Date.now();
    const progress = new FanfictionRuntimeProgress(reportProgress);
    try {
      const isDownload = ['download', 'update', 'refresh'].includes(request.operation);
      const pressure = isDownload ? await downloadPressure(workspace) : undefined;
      if (pressure) throw new ServiceUnavailableException({ message: 'Download is waiting for server resources', errorCode: pressure });
      if (signal?.aborted) throw new ServiceUnavailableException('FanFicFare operation cancelled');
      const response = await new Promise<Extract<RuntimeResponse, { ok: true }>>((resolve, reject) => {
        const child = spawn(this.config.python, ['-I', join(__dirname, 'runtime', 'fanficfare_wrapper.py')], {
          cwd: workspace,
          env: {
            HOME: workspace,
            TMPDIR: workspace,
            LANG: 'C.UTF-8',
            PYTHONDONTWRITEBYTECODE: '1',
            BOOKORBIT_PARENT_PID: String(process.pid),
            ...(browserSession ? { BOOKORBIT_BROWSER_SESSION: browserSession } : {}),
          },
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });
        const chunks: Buffer[] = [];
        let bytes = 0;
        let stdoutBytes = 0;
        let stderrBytes = 0;
        let failed = false;
        let timedOut = false;
        let stopReason = 'process_exit';
        const stop = (reason: string) => {
          stopReason = reason;
          failed = true;
          child.kill('SIGKILL');
        };
        let checking = false;
        let closed = false;
        const checkPressure = async () => {
          if (checking || failed) return;
          checking = true;
          try {
            const reason = await downloadPressure(workspace);
            if (reason && !closed && !failed) stop(reason);
          } catch {
            if (!closed && !failed) stop('resource_check_failed');
          } finally {
            checking = false;
          }
        };
        const monitor = isDownload ? setInterval(() => void checkPressure(), 1000) : undefined;
        const abort = () => stop('cancelled');
        const timer = setTimeout(() => {
          timedOut = true;
          stop('deadline');
        }, timeoutMs);
        signal?.addEventListener('abort', abort, { once: true });
        child.stdout.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          stdoutBytes += chunk.length;
          if (stdoutBytes > 1024 * 1024) stop('output_limit');
          else chunks.push(chunk);
        });
        child.stderr.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          stderrBytes += chunk.length;
          if (stderrBytes > 16 * 1024 * 1024) stop('output_limit');
          else progress.feed(chunk);
        });
        child.stdin.on('error', () => {
          /* Early process exit is handled by close. */
        });
        child.once('error', () => {
          stopReason = 'process_error';
          failed = true;
        });
        child.once('close', (code, exitSignal) => {
          closed = true;
          clearInterval(monitor);
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (failed || code !== 0) {
            this.logger.warn(
              `[fanfiction.runtime] [fail] operation=${request.operation} durationMs=${Date.now() - startedAt} errorClass=ProcessExit reason=${stopReason} exitCode=${Number.isInteger(code) ? code : 'none'} signal=${typeof exitSignal === 'string' ? exitSignal.replace(/[^A-Z0-9]/g, '').slice(0, 32) : 'none'} outputBytes=${bytes} - story worker exited before returning a result`,
            );
            return reject(
              new ServiceUnavailableException({
                message: 'Story download could not finish',
                errorCode: timedOut
                  ? 'download_timeout'
                  : ['download_memory_limit', 'download_storage_low'].includes(stopReason)
                    ? stopReason
                    : 'runtime_unavailable',
              }),
            );
          }
          try {
            const response = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RuntimeResponse;
            if (response.ok !== true) {
              const diagnostic = (value: unknown) => (typeof value === 'string' ? value.replace(/[^a-zA-Z0-9_.:]/g, '').slice(0, 160) : 'unknown');
              this.logger.warn(
                `[fanfiction.runtime] [fail] operation=${request.operation} durationMs=${Date.now() - startedAt} errorClass=${diagnostic(response.errorClass)} errorCode=${diagnostic(response.code)} location=${diagnostic(response.errorLocation)} httpStatus=${Number.isInteger(response.httpStatus) && response.httpStatus! >= 400 && response.httpStatus! <= 599 ? response.httpStatus : 'unknown'} - story operation failed`,
              );
              return reject(
                new BadRequestException({
                  message:
                    response.code === 'chapter_lock_conflict'
                      ? 'The website changed protected content. Review the locked chapter before updating.'
                      : 'FanFicFare could not complete the operation',
                  errorCode: response.code,
                }),
              );
            }
            resolve(response);
          } catch {
            reject(new ServiceUnavailableException('Invalid FanFicFare runtime response'));
          }
        });
        child.stdin.end(input);
      });
      await progress.flush();
      if (saveCookies && !localScribble) {
        if (signal?.aborted) throw new ServiceUnavailableException('FanFicFare operation cancelled');
        await saveCookies(validateRuntimeCookies(response.cookies));
      }
      return response.result;
    } finally {
      await progress.flush().catch(() => {});
      if (browserSession) await this.releaseBrowserSession(browserSession, request.operation);
      if (!control) this.active--;
    }
  }

  private async releaseBrowserSession(session: string, operation: RuntimeRequest['operation']): Promise<void> {
    const startedAt = Date.now();
    try {
      const endpoint = new URL(this.config.flaresolverrUrl!);
      if (endpoint.protocol !== 'http:' || endpoint.username || endpoint.password || endpoint.pathname !== '/v1' || endpoint.search || endpoint.hash)
        return;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: 'sessions.destroy', session }),
        signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
      // Python normally closes the session first. FlareSolverr reports an
      // already-removed session as HTTP 500 rather than an idempotent success.
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        while (reader) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > 4096) throw new Error('Browser cleanup response limit');
          chunks.push(value);
        }
      } finally {
        await reader?.cancel();
      }
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { status?: string; message?: string };
      if (response.status !== 500 || result.status !== 'error' || result.message !== "Error: The session doesn't exist.")
        throw new Error('Browser cleanup failed');
    } catch {
      this.logger.warn(
        `[fanfiction.browser_cleanup] [fail] operation=${operation} durationMs=${Date.now() - startedAt} errorClass=BrowserCleanupError - temporary browser session cleanup deferred`,
      );
    }
  }

  private async temporary(request: RuntimeRequest, signal?: AbortSignal, saveCookies?: FanfictionCookieSink): Promise<unknown> {
    return this.workspace((directory) => this.execute(request, directory, signal, saveCookies));
  }

  private async workspace<T>(operation: (directory: string) => Promise<T>): Promise<T> {
    const root = join(this.storage.appDataPath, 'fanfiction', 'runtime');
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (Date.now() >= this.nextWorkspaceSweep) {
      this.nextWorkspaceSweep = Date.now() + 60 * 60_000;
      await this.sweepWorkspaces(root).catch(() => this.logger.warn('[fanfiction.workspace_cleanup] [fail] - temporary folder cleanup deferred'));
    }
    const directory = await mkdtemp(join(root, 'operation-'));
    // Other replicas can sweep this shared directory during a long publication.
    const heartbeat = setInterval(() => {
      const now = new Date();
      void utimes(directory, now, now).catch(() => {});
    }, 60_000);
    heartbeat.unref();
    try {
      return await operation(directory);
    } finally {
      clearInterval(heartbeat);
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  private async sweepWorkspaces(root: string) {
    const cutoff = Date.now() - 24 * 60 * 60_000;
    for await (const entry of await opendir(root)) {
      if (!entry.isDirectory() || !/^operation-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
      const directory = join(root, entry.name);
      const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (info?.isDirectory() && info.mtimeMs < cutoff) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
