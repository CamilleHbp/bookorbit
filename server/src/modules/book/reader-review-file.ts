import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_READER_REVIEWS, type ReaderReview } from '@bookorbit/types';

export function readerReviewPath(root: string, bookId: number) {
  return join(root, 'reader-reviews', String(bookId) + '.json');
}

function isReaderReview(value: unknown): value is ReaderReview {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<ReaderReview>;
  if (![r.id, r.author, r.source, r.text].every((v) => typeof v === 'string' && v.trim().length > 0)) return false;
  if (r.kind !== 'summary' && r.kind !== 'excerpt' && r.kind !== 'review') return false;
  if (r.rating !== null && !(typeof r.rating === 'number' && r.rating > 0 && r.rating <= 5)) return false;
  const url = typeof r.url === 'string' ? URL.parse(r.url) : null;
  return url?.protocol === 'https:' && !url.username && !url.password;
}

export async function readReaderReviews(root: string, bookId: number): Promise<ReaderReview[]> {
  let body: string;
  try {
    body = await readFile(readerReviewPath(root, bookId), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const parsed: unknown = JSON.parse(body);
  if (!Array.isArray(parsed)) throw new TypeError('Invalid reader review collection');
  return parsed.filter(isReaderReview).slice(0, MAX_READER_REVIEWS);
}
