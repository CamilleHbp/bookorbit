// Run after packing/importing review files. A review without a score casts no vote.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
const directory = process.argv[2];
if (!directory) throw new Error('Provide the reader-reviews directory');
const client = new pg.Client(
  process.env.DATABASE_URL || {
    host: process.env.POSTGRES_HOST,
    database: process.env.POSTGRES_DB,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
  },
);
await client.connect();
try {
  await client.query('BEGIN');
  for (const name of await readdir(directory)) {
    if (!/^[1-9]\d*\.json$/.test(name)) continue;
    const id = Number.parseInt(name, 10);
    const reviews = JSON.parse(await readFile(join(directory, name), 'utf8'));
    const scores = reviews.map((r) => r.rating).filter((n) => Number.isFinite(n) && n > 0 && n <= 5);
    if (!scores.length) {
      await client.query("DELETE FROM book_community_ratings WHERE book_id=$1 AND provider='reader-reviews'", [id]);
      continue;
    }
    const average = scores.reduce((sum, n) => sum + n, 0) / scores.length;
    await client.query(
      "INSERT INTO book_community_ratings(book_id,provider,rating,rating_count) VALUES ($1,'reader-reviews',$2,$3) ON CONFLICT(book_id,provider) DO UPDATE SET rating=excluded.rating,rating_count=excluded.rating_count,updated_at=now()",
      [id, average, scores.length],
    );
  }
  await client.query('COMMIT');
} finally {
  await client.end();
}
