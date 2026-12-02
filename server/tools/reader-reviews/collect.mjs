// Feed newline-delimited {bookId, title, source?, goodreadsId?, isbn?} through stdin.
// Each source writes its own atomic batch. Reuse the output directory to resume.
import { createInterface } from 'node:readline';
import { access, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fictionLiveTarget, goodreadsTarget } from './sources.mjs';

const [provider, directory] = process.argv.slice(2);
if (!directory || !['fictionlive', 'goodreads'].includes(provider))
  throw new Error('Usage: node collect.mjs fictionlive|goodreads OUTPUT_DIRECTORY < books.ndjson');
await mkdir(directory, { recursive: true });
let attempted = 0;
let saved = 0;
let reviews = 0;
let failures = 0;
let blocked = false;
async function collect(book, target) {
  if (!Number.isSafeInteger(book.bookId) || book.bookId <= 0) throw new Error('Invalid book ID');
  const path = join(directory, book.bookId + '.' + provider + '.json');
  try {
    await access(path);
    return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  attempted++;
  try {
    const response = await fetch(target.url, {
      signal: AbortSignal.timeout(18000),
      headers: { 'User-Agent': 'BookOrbit/1.0 (public reader reviews)' },
    });
    if (response.status === 202 || response.status === 403 || response.status === 429) {
      blocked = true;
      throw new Error('Provider paused after HTTP ' + response.status);
    }
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 4_000_000) throw new Error('Page too large');
      chunks.push(chunk);
    }
    const items = target.read(Buffer.concat(chunks).toString('utf8')).slice(0, 50);
    const temp = path + '.' + randomUUID() + '.tmp';
    await writeFile(temp, JSON.stringify(items), { mode: 0o600 });
    await rename(temp, path);
    if (items.length) saved++;
    reviews += items.length;
  } catch (error) {
    failures++;
    console.error('[review-collection] [fail] bookId=%d errorClass=%s error=%j', book.bookId, error.name, error.message);
  }
  if (attempted % 25 === 0) console.log({ provider, attempted, saved, reviews, failures });
}
console.log('[review-collection] [start]', provider);
const pending = new Set();
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  if (blocked) break;
  if (!line.trim()) continue;
  const book = JSON.parse(line);
  const target = provider === 'fictionlive' ? fictionLiveTarget(book.source) : goodreadsTarget(book);
  if (!target) continue;
  const task = collect(book, target);
  pending.add(task);
  void task.then(
    () => pending.delete(task),
    () => pending.delete(task),
  );
  if (pending.size >= 1) await Promise.race(pending);
  await delay(1500);
}
await Promise.all(pending);
console.log('[review-collection] [end]', { provider, attempted, saved, reviews, failures, blocked });
