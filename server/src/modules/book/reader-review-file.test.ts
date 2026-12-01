import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readReaderReviews, readerReviewPath } from './reader-review-file';

it('reads bounded, attributed text for one book and omits invalid source links', async () => {
  const root = await mkdtemp(join(tmpdir(), 'book-reviews-'));
  try {
    expect(await readReaderReviews(root, 1)).toEqual([]);
    await mkdir(join(root, 'reader-reviews'));
    const row = {
      id: '32',
      source: 'Example',
      author: 'Reader',
      url: 'https://example.org/review/32',
      kind: 'summary',
      text: 'A reader opinion.',
      rating: null,
    };
    await writeFile(
      readerReviewPath(root, 1),
      JSON.stringify([{ ...row, url: 'file:///local' }, ...Array.from({ length: 60 }, (_, i) => ({ ...row, id: String(i) }))]),
    );
    const items = await readReaderReviews(root, 1);
    expect(items).toHaveLength(50);
    expect(items[0]).toEqual({ ...row, id: '0' });
    expect(await readReaderReviews(root, 2)).toEqual([]);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
