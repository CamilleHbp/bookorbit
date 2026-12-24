import { expect, it } from 'vitest';
import type { EpubRevisionManifest, RevisionChapter } from '@bookorbit/types';
import { chapterConflicts, localChapterEdits, storyChapterChanges, storyUpdateSafety } from './fanfiction-chapter-changes';
const chapter = (href: string, sourceUrl?: string, textHash = 'same'): RevisionChapter => ({
  href,
  title: href,
  sourceUrl,
  textHash,
  length: 0,
});

it('accepts identifiable unchanged chapters, ignoring explicitly generated pages', () => {
  const original: EpubRevisionManifest = {
    version: 1,
    contentHash: '',
    metadataHash: '',
    coverHash: null,
    chapters: [{ ...chapter('title'), generated: true }, chapter('one', 'https://example.org/1'), chapter('two', 'https://example.org/2')],
  };
  const next = { ...original, chapters: [...original.chapters, chapter('three', 'https://example.org/3')] };
  expect(
    storyUpdateSafety(original, {
      ...original,
      chapters: [original.chapters[0], chapter('one', 'https://example.org/1', 'rewritten'), original.chapters[2]],
    }).safety,
  ).toBe('content_only');
  expect(storyUpdateSafety(original, next).safety).toBe('append_only');
  expect(storyUpdateSafety(original, original).safety).toBe('unchanged');
  for (const chapters of [
    original.chapters.slice(0, 2),
    [original.chapters[0], original.chapters[2], original.chapters[1]],
    [...original.chapters, chapter('unknown')],
    [...original.chapters, chapter('duplicate', 'https://example.org/1')],
  ])
    expect(storyUpdateSafety(original, { ...original, chapters }).safety).toBe('review_required');
});
it('separates new chapters, edited chapters and metadata from generated pages', () => {
  const previous: EpubRevisionManifest = {
    version: 1,
    contentHash: '',
    coverHash: null,
    metadataHash: 'old',
    chapters: [chapter('one', 'https://example.org/1')],
  };
  const next = {
    ...previous,
    metadataHash: 'new',
    chapters: [chapter('title'), chapter('one', 'https://example.org/1', 'changed'), chapter('two', 'https://example.org/2')],
  };
  expect(storyChapterChanges(previous, next)).toEqual({ added: [{ href: 'two', title: 'two' }], changed: 1, metadataChanged: true });
});

it('compares the relative order of shared chapters for every adapter', () => {
  const manifest = (...ids: string[]): EpubRevisionManifest => ({
    version: 1,
    contentHash: '',
    metadataHash: '',
    coverHash: null,
    chapters: ids.map((id) => chapter(id, 'https://example.org/' + id)),
  });
  const old = manifest('a', 'b', 'c');
  expect(storyUpdateSafety(old, manifest('a', 'x', 'b', 'c'))).toEqual({ inserted: true, reordered: false, removed: 0, safety: 'insert_only' });
  const mixed = manifest('first', 'a', 'middle', 'b', 'c', 'last');
  expect(storyUpdateSafety(old, mixed).safety).toBe('insert_only');
  mixed.chapters[3].textHash = 'edited';
  expect(storyUpdateSafety(old, mixed).safety).toBe('content_only');
  expect(storyUpdateSafety(old, manifest('a', 'x', 'c')).safety).toBe('review_required');
  expect(storyUpdateSafety(old, manifest('a', 'x', 'c', 'b')).safety).toBe('review_required');
  expect(storyUpdateSafety(old, manifest('a', 'x', 'b', 'x', 'c')).safety).toBe('review_required');
  expect(storyUpdateSafety(old, manifest('b', 'c'))).toEqual({ reordered: false, removed: 1, safety: 'review_required' });
  expect(storyUpdateSafety(old, manifest('x', 'c', 'a'))).toEqual({ inserted: true, reordered: true, removed: 1, safety: 'review_required' });
});

it('identifies fiction.live ranges by story and start while preserving ordinary URLs', () => {
  const manifest = (site: string, end: number, hash: string): EpubRevisionManifest => ({
    version: 1,
    contentHash: '',
    metadataHash: '',
    coverHash: null,
    chapters: [chapter('one', `https://${site}/api/anonkun/chapters/story/10/${end}/`, hash)],
  });
  const old = manifest('fiction.live', 20, 'old');
  const next = manifest('fiction.live', 30, 'new');
  expect(storyChapterChanges(old, next)).toMatchObject({ changed: 1, added: [] });
  expect(storyUpdateSafety(old, next)).toEqual({ removed: 0, reordered: false, safety: 'content_only' });
  expect(storyUpdateSafety(old, manifest('fiction.live', 30, 'old')).safety).toBe('unchanged');
  expect(storyUpdateSafety(manifest('example.org', 20, 'old'), manifest('example.org', 30, 'new')).removed).toBe(1);
});

it('matches unique StoriesOnline chapter titles across URL formats and accepts edits while still flagging ambiguous titles', () => {
  const saved = chapter('Chapter 1', 'https://storiesonline.net/s/123:999/chapter-2-wrong-slug');
  const proposed = chapter('Chapter 1', 'https://storiesonline.net/s/123/current-title/1');
  const manifest = (...chapters: RevisionChapter[]): EpubRevisionManifest => ({
    version: 1,
    contentHash: '',
    metadataHash: '',
    coverHash: null,
    chapters,
  });
  expect(storyUpdateSafety(manifest(saved), manifest(proposed)).safety).toBe('unchanged');
  const edited = { ...proposed, textHash: 'edited' };
  expect(storyChapterChanges(manifest(saved), manifest(edited))).toMatchObject({ changed: 1, added: [] });
  expect(storyUpdateSafety(manifest(saved), manifest(edited)).safety).toBe('content_only');
  expect(storyUpdateSafety(manifest(saved), manifest({ ...proposed, sourceUrl: 'https://storiesonline.net/s/124/current-title/1' })).removed).toBe(1);
  expect(
    storyUpdateSafety(manifest(saved), manifest(proposed, { ...proposed, sourceUrl: 'https://storiesonline.net/s/123/current-title/2' })).safety,
  ).toBe('review_required');
});

it('keeps repeated chapter titles distinct when the website replaces every URL', () => {
  const chapters = [1, 2, 3].map((n) => ({
    ...chapter('Chapter 1', 'https://storiesonline.net/s/123:' + n + '/old', 'content' + n),
    length: 50,
    bodyHash: 'body' + n,
  }));
  const saved = { version: 1 as const, contentHash: '', metadataHash: '', coverHash: null, chapters };
  const next = { ...saved, chapters: chapters.map((c, i) => ({ ...c, sourceUrl: 'https://storiesonline.net/s/123/title/' + (i + 1) })) };
  next.chapters[2] = { ...next.chapters[2], textHash: 'with-site-footer', comparisonHash: chapters[2].textHash } as (typeof next.chapters)[number];
  expect(storyUpdateSafety(saved, next)).toMatchObject({ safety: 'unchanged', removed: 0 });
  expect(storyChapterChanges(saved, next)).toMatchObject({ changed: 0, added: [] });
  expect(storyUpdateSafety(saved, { ...next, chapters: [next.chapters[1], next.chapters[0], next.chapters[2]] }).reordered).toBe(true);
});

it('requires review when zero removals and no reordering cannot establish chapter identity', () => {
  const previous = { version: 1 as const, contentHash: '', metadataHash: '', coverHash: null, chapters: [chapter('one')] };
  const next = { ...previous, chapters: [chapter('one', undefined, 'edited')] };
  expect(storyUpdateSafety(previous, next)).toMatchObject({ safety: 'review_required', removed: 0, reordered: false });
});

it('reviews only equal-length rewrites and reductions and binds choices to both chapter bodies', () => {
  const edition = (hash: string, length: number): EpubRevisionManifest => ({
    version: 1,
    metadataHash: '',
    contentHash: '',
    coverHash: null,
    chapters: [{ ...chapter('one', 'https://example.org/1', hash), bodyHash: hash, bodyLength: length }],
  });
  const editedAt = Date.parse('2026-01-03T10:00:00Z');
  const edits = new Map([['https://example.org/1', { at: editedAt }]]);
  const saved = edition('original', 10);
  const remote = (hash: string, length: number, modifiedAt = editedAt + 1) => {
    const incoming = edition(hash, length);
    incoming.chapters[0].sourceModifiedAt = modifiedAt;
    return incoming;
  };
  expect(chapterConflicts(saved, remote('original', 10), edits)).toEqual([]);
  expect(chapterConflicts(saved, edition('undated', 11), edits)).toEqual([]);
  expect(chapterConflicts(saved, remote('older', 11, editedAt - 1), edits)).toEqual([]);
  expect(chapterConflicts(saved, remote('same-time', 11, editedAt), edits)).toEqual([]);
  expect(chapterConflicts(saved, remote('unmodified-locally', 11), new Map())).toEqual([]);
  expect(chapterConflicts(saved, remote('expanded', 11), edits)).toHaveLength(1);
  const [equal] = chapterConflicts(saved, remote('rewrite', 10), edits);
  expect(equal.savedLength).toBe(10);
  const illustrated = remote('original', 10);
  illustrated.chapters[0].illustrationHash = 'new illustration';
  expect(chapterConflicts(saved, illustrated, edits)).toHaveLength(1);
  const shorter = remote('reduced', 8);
  const [conflict] = chapterConflicts(saved, shorter, edits);
  const reviewed = [{ ...conflict, decision: 'saved' as const }];
  expect(chapterConflicts(saved, shorter, edits, reviewed)[0].decision).toBe('saved');
  expect(chapterConflicts(saved, remote('different', 8), edits, reviewed)[0].decision).toBeUndefined();
});

it('dates the last local change per chapter across later updates and metadata-only writes', () => {
  const first = 'https://example.org/1';
  const second = 'https://example.org/2';
  const chapterRows = (a: string, b: string) => [chapter('one', first, a), chapter('two', second, b)];
  const edits = localChapterEdits([
    { reason: 'fanficfare', createdAt: new Date(5000), chapters: chapterRows('local', 'website') },
    { reason: 'file_write', createdAt: new Date(4000), chapters: chapterRows('local', 'old') },
    { reason: 'replacement', createdAt: new Date(3000), chapters: chapterRows('local', 'old') },
    { reason: 'baseline', createdAt: new Date(2000), chapters: chapterRows('original', 'old') },
  ]);
  expect([...edits]).toEqual([[first, { at: 3000, sourceUrl: first }]]);
});
