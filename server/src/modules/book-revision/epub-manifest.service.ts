import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { stat } from 'node:fs/promises';
import * as unzipper from 'unzipper';
import { XMLParser } from 'fast-xml-parser';
import { load } from 'cheerio';
import type { EpubRevisionManifest, RevisionChapter } from '@bookorbit/types';
import { boundAnchorText, normalizeAnchorText, scalarLength } from './anchor-text';
import { generatedPageText, isFanficfarePackage, semanticPackageMetadata, visibleChapterText } from './epub-semantic-metadata';
import { checkEpubDirectoryBudget } from './epub-directory-budget';

const MAX_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 512 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true, processEntities: false });

interface PackageDocument {
  metadata?: unknown;
  manifest?: { item?: ManifestItem | ManifestItem[] };
  spine?: { itemref?: { '@_idref'?: string; '@_linear'?: string } | { '@_idref'?: string; '@_linear'?: string }[] };
}
interface ManifestItem {
  '@_id'?: string;
  '@_href'?: string;
  '@_media-type'?: string;
  '@_properties'?: string;
}

function list<T>(value: T | T[] | undefined): T[] {
  return value == null ? [] : Array.isArray(value) ? value : [value];
}
function digest(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  return typeof value === 'string' ? normalizeAnchorText(value) : value;
}

function archivePath(value: string): string {
  if (
    !value ||
    value.length > 4096 ||
    value.includes('\\') ||
    value.includes('\0') ||
    value.startsWith('/') ||
    value.split('/').includes('..') ||
    /^[a-z][a-z\d+.-]*:/i.test(value)
  ) {
    throw new BadRequestException('EPUB contains an unsafe archive path');
  }
  return posix.normalize(value);
}

function resolveHref(base: string, href: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(href.split('#')[0].split('?')[0]);
  } catch {
    throw new BadRequestException('EPUB contains an invalid resource reference');
  }
  if (!decoded || decoded.startsWith('/') || decoded.includes('\\') || /^[a-z][a-z\d+.-]*:/i.test(decoded)) {
    throw new BadRequestException('EPUB references an unsafe resource');
  }
  return archivePath(posix.join(base, decoded));
}

@Injectable()
export class EpubManifestService {
  async sourceEvidence(path: string) {
    const { pkg } = await this.openPackage(path);
    const metadata = pkg.metadata && typeof pkg.metadata === 'object' ? (pkg.metadata as Record<string, unknown>) : {};
    const values = (field: string) =>
      list(metadata[field])
        .slice(0, 100)
        .map((value) =>
          typeof value === 'string'
            ? value
            : value && typeof value === 'object' && '#text' in value && typeof value['#text'] === 'string'
              ? value['#text']
              : '',
        );
    const sourceUrls = [
      ...new Set(
        [...values('source'), ...values('identifier')]
          .map((value) => value.trim().replace(/^url:/i, ''))
          .filter((value) => /^https?:\/\//i.test(value) && value.length <= 4096),
      ),
    ].slice(0, 10);
    const fanficfare = isFanficfarePackage(metadata);
    const chapterCount = list(pkg.manifest?.item).filter(
      (item) =>
        item['@_media-type'] === 'application/xhtml+xml' &&
        (fanficfare ? /^file\d+$/.test(item['@_id'] ?? '') : !['cover', 'nav', 'toc'].includes(item['@_id'] ?? '')),
    ).length;
    return {
      sourceUrls,
      fanficfare,
      chapterCount,
      title: boundAnchorText(normalizeAnchorText(values('title')[0] ?? ''), 500),
      authors: values('creator')
        .filter(Boolean)
        .map((author) => boundAnchorText(normalizeAnchorText(author), 500)),
    };
  }

  async inspect(path: string): Promise<EpubRevisionManifest> {
    const { pkg, packagePath, read } = await this.openPackage(path);
    const base = posix.dirname(packagePath);
    const items = new Map<string, ManifestItem>();
    for (const item of list(pkg.manifest?.item)) {
      if (!item['@_id'] || !item['@_href'] || items.has(item['@_id'])) throw new BadRequestException('Invalid EPUB manifest identity');
      items.set(item['@_id'], item);
    }
    const chapters: RevisionChapter[] = [];
    const contentChapters: string[] = [];
    const illustrations = new Map<number, string[]>();
    const generatedMetadata: string[] = [];
    const fanficfare = isFanficfarePackage(pkg.metadata);
    const spine = list(pkg.spine?.itemref);
    if (spine.length > MAX_ENTRIES || items.size > MAX_ENTRIES) throw new BadRequestException('EPUB manifest exceeds the item limit');
    for (const ref of spine) {
      const item = items.get(ref['@_idref'] ?? '');
      if (!item) throw new BadRequestException('EPUB spine references a missing chapter');
      if (ref['@_linear'] === 'no') continue;
      const href = resolveHref(base, item['@_href']!);
      const html = (await read(href)).toString();
      const $ = load(html);
      const sourceUrl = $('meta[name="chapterurl"]').first().attr('content') ?? $('a.chapterurl').first().attr('href');
      const sourceModifiedAt = sourceUrl ? Number(/<!-- bookorbit:source-modified:(\d{10}) -->/.exec(html)?.[1]) * 1000 : NaN;
      const emptyFictionHome =
        fanficfare &&
        /^https:\/\/fiction\.live\/api\/anonkun\/chapters\/[\w-]+\/\d+\/\d+\/?$/.test(sourceUrl ?? '') &&
        posix.basename(href) === 'file0001.xhtml' &&
        $('meta[name="chapterorigtitle"]').attr('content') === 'Home' &&
        $('body.fff_chapter > h3.fff_chapter_title').length === 1 &&
        $('body')
          .find('*')
          .toArray()
          .every((el) => el.name === 'h3' || (['div', 'br'].includes(el.name) && !Object.keys(el.attribs).length)) &&
        $('body').text().trim() === $('h3.fff_chapter_title').text().trim();
      $('script, style, head, [hidden]').remove();
      const title = boundAnchorText(normalizeAnchorText($('h1,h2,h3').first().text()), 512);
      const generated =
        fanficfare && ['title_page', 'toc_page', 'log_page', 'cover'].includes(item['@_id']!) && posix.basename(href) === `${item['@_id']}.xhtml`;
      // Keep the original text hash for reader anchors. Website decorations and
      // FanFicFare chapter headings can change independently of the story text.
      const semantic = fanficfare && !generated && sourceUrl ? load(html) : undefined;
      let membershipNotice = false;
      if (semantic && /^https?:\/\/(?:www\.)?storiesonline\.net\//i.test(sourceUrl!)) {
        membershipNotice = semantic('article h4.end#theend, article div.notice')
          .toArray()
          .some((el) => {
            const notice = semantic(el);
            const message = normalizeAnchorText(notice.text()).toLowerCase();
            return (
              notice.find('a[href$="/doc/Premier_Services_Details"]').length === 1 &&
              ['rest of this story requires a premier membership', 'for the rest of this story you need a premier membership'].includes(message)
            );
          });
        const end = semantic('article > h2.end#theend:last-child');
        if (end.length === 1 && end.text().trim() === 'The End') end.remove();
      }
      const comparisonHash = semantic ? digest(visibleChapterText(semantic)) : undefined;
      semantic?.('body.fff_chapter > h3.fff_chapter_title:first-child').remove();
      const bodyText = semantic ? normalizeAnchorText(semantic('body').text()) : undefined;
      if (semantic) {
        const refs = semantic('body img, body image')
          .toArray()
          .map((node) => {
            const image = semantic(node);
            const ref = image.attr('src') ?? image.attr('href') ?? image.attr('xlink:href') ?? '';
            try {
              return resolveHref(posix.dirname(href), ref);
            } catch {
              return digest(ref);
            }
          });
        if (refs.length) illustrations.set(chapters.length, refs);
      }
      const text = visibleChapterText($);
      const textHash = digest(text);
      if (!generated && !emptyFictionHome) contentChapters.push(textHash);
      else if (generated && item['@_id'] !== 'log_page' && item['@_id'] !== 'cover')
        generatedMetadata.push(digest(generatedPageText(html, item['@_id'] === 'title_page')));
      chapters.push({
        ...(generated || emptyFictionHome ? { generated: true } : {}),
        href,
        title,
        ...(sourceUrl && sourceUrl.length <= 2048 && /^https?:\/\//i.test(sourceUrl) ? { sourceUrl } : {}),
        textHash,
        ...(Number.isFinite(sourceModifiedAt) && sourceModifiedAt <= Date.now() ? { sourceModifiedAt } : {}),
        ...(comparisonHash && comparisonHash !== textHash ? { comparisonHash } : {}),
        ...(membershipNotice ? { membershipNotice: true } : {}),
        ...(bodyText !== undefined ? { bodyHash: digest(bodyText), bodyLength: scalarLength(bodyText) } : {}),
        length: scalarLength(text),
      });
    }
    if (!chapters.length || (fanficfare && !contentChapters.length)) throw new BadRequestException('EPUB has no readable chapters');
    let coverHash: string | null = null;
    const metadata = pkg.metadata as
      { meta?: { '@_name'?: string; '@_content'?: string } | { '@_name'?: string; '@_content'?: string }[] } | undefined;
    const coverId = list(metadata?.meta).find((meta) => meta['@_name'] === 'cover')?.['@_content'];
    const resources: string[] = [];
    const assetHashes = new Map<string, string>();
    for (const item of items.values()) {
      const media = item['@_media-type'] ?? '';
      if (media === 'application/xhtml+xml' || media === 'text/html' || media === 'application/x-dtbncx+xml') continue;
      const resource = resolveHref(base, item['@_href']!);
      const hash = digest(await read(resource));
      if (illustrations.size) assetHashes.set(resource, hash);
      if (item['@_id'] === coverId || (item['@_properties'] ?? '').split(/\s+/).includes('cover-image')) coverHash = hash;
      else resources.push(hash);
    }
    for (const [index, refs] of illustrations)
      chapters[index].illustrationHash = digest(JSON.stringify(refs.map((ref) => assetHashes.get(ref) ?? ref)));
    return {
      version: 1,
      chapters,
      contentHash: digest(
        JSON.stringify({
          chapters: contentChapters,
          resources: resources.sort(),
          ...(illustrations.size ? { illustrations: [...illustrations.keys()].map((i) => [i, chapters[i].illustrationHash]) } : {}),
        }),
      ),
      metadataHash: digest(JSON.stringify(canonical({ package: semanticPackageMetadata(pkg.metadata), generated: generatedMetadata }))),
      coverHash,
    };
  }

  async chapterTextReader(path: string) {
    const { read } = await this.openPackage(path);
    return async (href: string) => visibleChapterText(load((await read(href)).toString()));
  }

  private async openPackage(path: string) {
    const expansionBudget = Math.max(MAX_EXPANDED_BYTES, (await stat(path)).size * 64);
    await checkEpubDirectoryBudget(path);
    let zip: unzipper.CentralDirectory;
    try {
      zip = await unzipper.Open.file(path);
    } catch {
      throw new BadRequestException('Invalid EPUB archive');
    }
    if (zip.files.length > MAX_ENTRIES) throw new BadRequestException('EPUB contains too many archive entries');
    const files = new Map<string, unzipper.File>();
    let expanded = 0;
    for (const entry of zip.files) {
      const name = archivePath(entry.path);
      if (files.has(name)) throw new BadRequestException('EPUB contains duplicate archive entries');
      if (entry.uncompressedSize > MAX_ENTRY_BYTES || (expanded += entry.uncompressedSize) > expansionBudget) {
        throw new BadRequestException('EPUB exceeds the expanded size limit');
      }
      files.set(name, entry);
    }
    const read = async (name: string): Promise<Buffer> => {
      const entry = files.get(name);
      if (!entry || entry.type !== 'File') throw new BadRequestException('EPUB is missing a required resource');
      const chunks: Buffer[] = [];
      let bytes = 0;
      const stream = entry.stream();
      try {
        for await (const chunk of stream) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          bytes += buffer.length;
          if (bytes > MAX_ENTRY_BYTES || bytes > entry.uncompressedSize) throw new BadRequestException('EPUB resource exceeds its declared size');
          chunks.push(buffer);
        }
      } catch {
        throw new BadRequestException('EPUB resource is invalid or exceeds its size limit');
      } finally {
        stream.destroy();
      }
      if (bytes !== entry.uncompressedSize) throw new BadRequestException('EPUB resource is truncated');
      return Buffer.concat(chunks, bytes);
    };
    if ((await read('mimetype')).toString().trim() !== 'application/epub+zip') throw new BadRequestException('File is not an EPUB');
    const container = this.parseXml((await read('META-INF/container.xml')).toString()) as {
      container?: { rootfiles?: { rootfile?: { '@_full-path'?: string } | { '@_full-path'?: string }[] } };
    };
    const rootPath = list(container.container?.rootfiles?.rootfile)[0]?.['@_full-path'];
    if (!rootPath) throw new BadRequestException('EPUB has no package document');
    const packagePath = archivePath(rootPath);
    const document = this.parseXml((await read(packagePath)).toString()) as { package?: PackageDocument };
    const pkg = document.package;
    if (!pkg) throw new BadRequestException('Invalid EPUB package document');
    if (list(pkg.manifest?.item).length > MAX_ENTRIES || list(pkg.spine?.itemref).length > MAX_ENTRIES)
      throw new BadRequestException('EPUB manifest exceeds the item limit');
    return { pkg, packagePath, read };
  }

  private parseXml(text: string): unknown {
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new BadRequestException('EPUB package declarations are not supported');
    try {
      return parser.parse(text);
    } catch {
      throw new BadRequestException('Invalid EPUB XML');
    }
  }
}
