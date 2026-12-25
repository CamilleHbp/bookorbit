import { sql, type SQLWrapper } from 'drizzle-orm';

// A display name such as Science Fiction owns the science-fiction.* path.
export function genrePath(name: SQLWrapper | string) {
  return sql<string>`replace(lower(${name}), ' ', '-')`;
}
export function subgenreOf(child: SQLWrapper, parent: SQLWrapper | string) {
  return sql`starts_with(${genrePath(child)}, ${genrePath(parent)} || '.')`;
}
