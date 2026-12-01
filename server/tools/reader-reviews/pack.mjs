// Merge source batches into per-book files for the app data directory's reader-reviews folder.
// Supply web summaries as <bookId>.web.json with author, source, url, kind, text, id and rating.
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_READER_REVIEWS } from '@bookorbit/types';

const [staging, output] = process.argv.slice(2);
if (!staging || !output) throw new Error('Usage: node pack.mjs STAGING_DIRECTORY OUTPUT_DIRECTORY');
await mkdir(output, { recursive: true });
const inputs = new Map();
for (const name of await readdir(staging)) {
  const match = /^(\d+)\.(\w+)\.json$/.exec(name);
  if (!match) continue;
  const [, book, provider] = match;
  if (!inputs.has(book)) inputs.set(book, []);
  inputs.get(book).push({ provider, name });
}
let books = 0;
let reviews = 0;
const rank = (provider) => (provider === 'web' ? 0 : provider === 'goodreads' ? 2 : 1);
for (const [book, files] of inputs) {
  const unique = new Map();
  for (const { name } of files.sort((a, b) => rank(a.provider) - rank(b.provider))) {
    for (const entry of JSON.parse(await readFile(join(staging, name), 'utf8'))) {
      const key = entry.source + ':' + entry.id;
      if (!unique.has(key)) unique.set(key, entry);
    }
  }
  if (!unique.size) continue;
  const items = [...unique.values()].slice(0, MAX_READER_REVIEWS);
  const target = join(output, book + '.json');
  const temp = target + '.' + randomUUID() + '.tmp';
  await writeFile(temp, JSON.stringify(items), { mode: 0o600 });
  await rename(temp, target);
  reviews += items.length;
  books++;
}
console.log({ books, reviews });
