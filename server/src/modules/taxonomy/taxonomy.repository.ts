import { alias } from 'drizzle-orm/pg-core';
import { genrePath, subgenreOf } from '../../common/utils/genre-path';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import type { ContentFilterRules, TaxonomyIndexSort, TaxonomyKind, TaxonomyLibraryCount, TaxonomyName } from '@bookorbit/types';
import { accentInsensitiveIlike, buildSearchPattern } from '../../common/utils/accent-insensitive-search.utils';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import { workCountSql } from '../../db/book-work-key';
import * as schema from '../../db/schema';
import { bookGenres, bookLinks, bookMetadata, bookTags, books, genres, libraries, tags, userBookStatus } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

const parent = alias(genres, 'parent_genre');
const rootJoin = sql`position('.' in ${genres.name}) > 0 and ${genrePath(parent.name)} = split_part(${genrePath(genres.name)}, '.', 1)`;
const genreRoot = sql<string>`coalesce(${parent.name}, ${genres.name})`;

function member(kind: TaxonomyKind, id: number) {
  if (kind === 'tag') return eq(bookTags.tagId, id);
  return sql`${bookGenres.genreId} in (select child.id from genres child join genres root on root.id=${id}
 where child.id=root.id or ${subgenreOf(sql`child.name`, sql`root.name`)})`;
}

const tagRoot = sql<string>`coalesce(nullif(split_part(${tags.name}, '.', 1), ''), ${tags.name})`;

function tagLevel(parent?: string): SQL<string> {
  if (!parent) return tagRoot;
  // A literal depth keeps SELECT, GROUP BY and ORDER BY identical in PostgreSQL.
  const depth = sql.raw(String(parent.split('.').length + 1));
  return sql<string>`array_to_string((string_to_array(${tags.name}, '.'))[1:${depth}], '.')`;
}

const KIND_TABLES = {
  genre: { entity: genres, junction: bookGenres, entityId: bookGenres.genreId, bookId: bookGenres.bookId },
  tag: { entity: tags, junction: bookTags, entityId: bookTags.tagId, bookId: bookTags.bookId },
} as const;

type KindTables = (typeof KIND_TABLES)[TaxonomyKind];

export const TAXONOMY_COVER_COUNT = 3;

/**
 * pg_trgm's strict word similarity compares whole words, so "Fantasy" finds "Epic Fantasy" and
 * "Fantasies" without "Romantasy" or "Fanfare". Measured both ways so a long name finds its short
 * parent as well as the other way round.
 */
const SIMILAR_NAME_THRESHOLD = 0.5;

export interface TaxonomyVisibility {
  libraryIds: number[];
  contentFilters?: ContentFilterRules;
}

export interface TaxonomySummaryRow {
  id: number;
  name: string;
  bookCount: number;
  readCount: number;
  readingCount: number;
  libraryCount: number;
  lastAddedAt: string | null;
}

export interface TaxonomyEntry {
  id: number;
  name: string;
}

@Injectable()
export class TaxonomyRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async hasVisibleTag(name: string, visibility: TaxonomyVisibility): Promise<boolean> {
    if (!visibility.libraryIds.length) return false;
    const rows = await this.db
      .select({ id: tags.id })
      .from(tags)
      .innerJoin(bookTags, eq(bookTags.tagId, tags.id))
      .innerJoin(books, eq(books.id, bookTags.bookId))
      .where(and(...this.visibilityClauses(visibility), sql`(${tags.name} = ${name} or starts_with(${tags.name}, ${name + '.'}))`))
      .limit(1);
    return rows.length > 0;
  }

  async findPage(params: {
    kind: TaxonomyKind;
    visibility: TaxonomyVisibility;
    userId: number;
    q?: string;
    groupTags?: boolean;
    tagParent?: string;
    page: number;
    size: number;
    sort: TaxonomyIndexSort;
    order: 'asc' | 'desc';
  }): Promise<{ items: TaxonomySummaryRow[]; total: number }> {
    const t = KIND_TABLES[params.kind];
    const conditions = this.visibilityClauses(params.visibility);
    const grouped = params.groupTags;
    const genreGroups = grouped && params.kind === 'genre' && !params.tagParent;
    const level = genreGroups ? genreRoot : grouped && params.kind === 'tag' ? tagLevel(params.tagParent) : undefined;
    if (grouped && params.tagParent)
      conditions.push(
        params.kind === 'genre' ? subgenreOf(genres.name, params.tagParent) : sql`starts_with(${tags.name}, ${params.tagParent + '.'})`,
      );
    const name = level ?? t.entity.name;
    // Negative keys identify virtual groups. A visible member gives each sibling a unique key.
    const id = genreGroups
      ? sql<number>`coalesce(-min(${parent.id}),min(${genres.id}))`.mapWith(Number)
      : level
        ? sql<number>`case when bool_or(${tags.name} <> ${level}) then -min(${tags.id}) else min(${tags.id}) end`.mapWith(Number)
        : t.entity.id;
    if (params.q) conditions.push(accentInsensitiveIlike(t.entity.name, buildSearchPattern(params.q)));

    const bookCount = sql<number>`count(distinct ${books.id})::int`;
    const readCount = sql<number>`count(distinct case when ${userBookStatus.status} = 'read' then ${books.id} end)::int`;
    const readingCount = sql<number>`count(distinct case when ${userBookStatus.status} in ('reading', 'rereading') then ${books.id} end)::int`;
    const libraryCount = sql<number>`count(distinct ${books.libraryId})::int`;
    const lastAddedAt = sql<Date | null>`max(${books.addedAt})`.mapWith(books.addedAt);
    // count(*) over () runs after grouping, so it counts names rather than books.
    const total = sql<number>`(count(*) over ())::int`;

    const listing = this.db
      .select({
        id,
        name,
        bookCount,
        readCount,
        readingCount,
        libraryCount,
        lastAddedAt,
        total,
      })
      .from(t.junction)
      .innerJoin(t.entity, eq(t.entity.id, t.entityId))
      .innerJoin(books, eq(books.id, t.bookId))
      .leftJoin(userBookStatus, and(eq(userBookStatus.bookId, books.id), eq(userBookStatus.userId, params.userId)))
      .$dynamic();
    if (genreGroups) listing.leftJoin(parent, rootJoin);
    const rows = await listing
      .where(and(...conditions))
      .groupBy(...(level ? [level] : [t.entity.id, t.entity.name]))
      .orderBy(...this.sortExpression(t, level, params.sort, params.order, { bookCount, readCount, libraryCount, lastAddedAt }))
      .limit(params.size)
      .offset(params.page * params.size);

    if (rows.length === 0) {
      const totalPastEnd = params.page > 0 ? await this.countVisible(params.kind, params.visibility, params.q, grouped, params.tagParent) : 0;
      return { items: [], total: totalPastEnd };
    }

    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        bookCount: row.bookCount,
        readCount: row.readCount,
        readingCount: row.readingCount,
        libraryCount: row.libraryCount,
        lastAddedAt: row.lastAddedAt ? new Date(row.lastAddedAt).toISOString() : null,
      })),
      total: rows[0].total,
    };
  }

  async countTags(visibility: TaxonomyVisibility): Promise<{ tags: number; tagGroups: number }> {
    if (!visibility.libraryIds.length) return { tags: 0, tagGroups: 0 };
    const [counts] = await this.db
      .select({
        tags: sql<number>`count(distinct ${bookTags.tagId})::int`,
        tagGroups: sql<number>`count(distinct ${tagRoot})::int`,
      })
      .from(bookTags)
      .innerJoin(tags, eq(tags.id, bookTags.tagId))
      .innerJoin(books, eq(books.id, bookTags.bookId))
      .where(and(...this.visibilityClauses(visibility)));
    return counts;
  }

  async countVisible(kind: TaxonomyKind, visibility: TaxonomyVisibility, q?: string, groupTags = false, tagParent?: string): Promise<number> {
    if (visibility.libraryIds.length === 0) return 0;
    const t = KIND_TABLES[kind];
    const conditions = this.visibilityClauses(visibility);
    const grouped = groupTags;
    const genreGroups = grouped && kind === 'genre' && !tagParent;
    if (grouped && tagParent)
      conditions.push(kind === 'genre' ? subgenreOf(genres.name, tagParent) : sql`starts_with(${tags.name}, ${tagParent + '.'})`);
    const query = this.db
      .select({ total: sql<number>`count(distinct ${genreGroups ? genreRoot : grouped && kind === 'tag' ? tagLevel(tagParent) : t.entityId})::int` })
      .from(t.junction)
      .innerJoin(books, eq(books.id, t.bookId))
      .$dynamic();
    if (q || grouped) query.innerJoin(t.entity, eq(t.entity.id, t.entityId));
    if (genreGroups) query.leftJoin(parent, rootJoin);
    if (q) {
      conditions.push(accentInsensitiveIlike(t.entity.name, buildSearchPattern(q)));
    }
    const [row] = await query.where(and(...conditions));
    return Number(row?.total ?? 0);
  }

  /** Newest books with a cover first, at most {@link TAXONOMY_COVER_COUNT} per name. */
  async findCoverBookIds(kind: TaxonomyKind, ids: number[], visibility: TaxonomyVisibility): Promise<Map<number, number[]>> {
    const result = new Map<number, number[]>();
    if (ids.length === 0) return result;
    const t = KIND_TABLES[kind];
    const idList = sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    );
    // A lateral top-N per name reads a few index entries each instead of sorting every member of a
    // large genre just to keep three.
    const rows = await this.db.execute<{ entityId: number; bookId: number }>(sql`
      select picked.entity_id as "entityId", picked.book_id as "bookId"
      from unnest(array[${idList}]::int[]) as wanted(id)
      cross join lateral (
        select wanted.id as entity_id, ${books.id} as book_id
        from ${t.junction}
        inner join ${books} on ${books.id} = ${t.bookId}
        inner join ${bookMetadata} on ${bookMetadata.bookId} = ${books.id}
        where ${t.entityId} = wanted.id
          and ${bookMetadata.coverSource} is not null
          and ${and(...this.visibilityClauses(visibility))}
        order by ${books.addedAt} desc, ${books.id} desc
        limit ${TAXONOMY_COVER_COUNT}
      ) as picked
    `);
    for (const row of rows.rows) {
      const list = result.get(row.entityId) ?? [];
      list.push(row.bookId);
      result.set(row.entityId, list);
    }
    return result;
  }

  async findEntry(kind: TaxonomyKind, id: number): Promise<TaxonomyEntry | null> {
    const t = KIND_TABLES[kind];
    const [row] = await this.db.select({ id: t.entity.id, name: t.entity.name }).from(t.entity).where(eq(t.entity.id, id)).limit(1);
    return row ?? null;
  }

  /** Whether any book the viewer can see carries this name. */
  async hasVisibleBooks(kind: TaxonomyKind, id: number, visibility: TaxonomyVisibility): Promise<boolean> {
    if (visibility.libraryIds.length === 0) return false;
    const t = KIND_TABLES[kind];
    const rows = await this.db
      .select({ one: sql`1` })
      .from(t.junction)
      .innerJoin(books, eq(books.id, t.bookId))
      .where(and(member(kind, id), ...this.visibilityClauses(visibility)))
      .limit(1);
    return rows.length > 0;
  }

  async findLibraryCounts(kind: TaxonomyKind, id: number, visibility: TaxonomyVisibility): Promise<TaxonomyLibraryCount[]> {
    if (visibility.libraryIds.length === 0) return [];
    const t = KIND_TABLES[kind];
    const bookCount = sql<number>`count(distinct ${books.id})::int`;
    return this.db
      .select({ id: libraries.id, name: libraries.name, bookCount, workCount: workCountSql })
      .from(t.junction)
      .innerJoin(books, eq(books.id, t.bookId))
      .innerJoin(libraries, eq(libraries.id, books.libraryId))
      .leftJoin(bookLinks, eq(bookLinks.bookId, books.id))
      .where(and(member(kind, id), ...this.visibilityClauses(visibility)))
      .groupBy(libraries.id, libraries.name)
      .orderBy(desc(bookCount), asc(libraries.name));
  }

  /** Works carrying the name in every visible library. Editions can sit in different ones, so the per-library counts do not add up to this. */
  async countWorks(kind: TaxonomyKind, id: number, visibility: TaxonomyVisibility): Promise<number> {
    if (visibility.libraryIds.length === 0) return 0;
    const t = KIND_TABLES[kind];
    const [row] = await this.db
      .select({ total: workCountSql })
      .from(t.junction)
      .innerJoin(books, eq(books.id, t.bookId))
      .leftJoin(bookLinks, eq(bookLinks.bookId, books.id))
      .where(and(member(kind, id), ...this.visibilityClauses(visibility)));
    return row?.total ?? 0;
  }

  async findSimilar(kind: TaxonomyKind, entry: TaxonomyEntry, visibility: TaxonomyVisibility, limit: number): Promise<TaxonomyName[]> {
    if (visibility.libraryIds.length === 0) return [];
    const t = KIND_TABLES[kind];
    const needle = sql`public.bookorbit_unaccent(${entry.name})`;
    const candidate = sql`public.bookorbit_unaccent(${t.entity.name})`;
    const bookCount = sql<number>`count(distinct ${books.id})::int`;
    return this.db
      .select({ id: t.entity.id, name: t.entity.name, bookCount })
      .from(t.entity)
      .innerJoin(t.junction, eq(t.entityId, t.entity.id))
      .innerJoin(books, eq(books.id, t.bookId))
      .where(
        and(
          ne(t.entity.id, entry.id),
          sql`(strict_word_similarity(${needle}, ${candidate}) >= ${SIMILAR_NAME_THRESHOLD} or strict_word_similarity(${candidate}, ${needle}) >= ${SIMILAR_NAME_THRESHOLD})`,
          ...this.visibilityClauses(visibility),
        ),
      )
      .groupBy(t.entity.id, t.entity.name)
      .orderBy(desc(bookCount), asc(this.nameKey(t)))
      .limit(limit);
  }

  /** Restricts a book query to books carrying this genre or tag. */
  membershipClause(kind: TaxonomyKind, id: number): SQL {
    const t = KIND_TABLES[kind];
    const members = this.db
      .select({ one: sql`1` })
      .from(t.junction)
      .where(and(eq(t.bookId, books.id), member(kind, id)));
    return sql`exists (${members})`;
  }

  private visibilityClauses(visibility: TaxonomyVisibility): SQL[] {
    return [
      inArray(books.libraryId, visibility.libraryIds),
      ...(visibility.contentFilters ? buildContentFilterClauses(visibility.contentFilters, this.db) : []),
    ];
  }

  private nameKey(t: KindTables): SQL<string> {
    return sql<string>`lower(public.bookorbit_unaccent(${t.entity.name}))`;
  }

  private sortExpression(
    t: KindTables,
    level: SQL<string> | undefined,
    sort: TaxonomyIndexSort,
    order: 'asc' | 'desc',
    exprs: { bookCount: SQL<number>; readCount: SQL<number>; libraryCount: SQL<number>; lastAddedAt: SQL<Date | null> },
  ): SQL[] {
    const dir = order === 'asc' ? asc : desc;
    const key = level ? sql<string>`lower(public.bookorbit_unaccent(${level}))` : this.nameKey(t);
    const byName = asc(key);
    const tie = level ?? t.entity.id;
    switch (sort) {
      case 'bookCount':
        return [dir(exprs.bookCount), byName, asc(tie)];
      case 'readProgress':
        return [dir(sql`${exprs.readCount}::float / nullif(${exprs.bookCount}, 0)`), dir(exprs.readCount), byName, asc(tie)];
      case 'libraryCount':
        return [dir(exprs.libraryCount), desc(exprs.bookCount), byName, asc(tie)];
      case 'lastAddedAt':
        return [dir(exprs.lastAddedAt), byName, asc(tie)];
      case 'name':
      default:
        return [dir(key), dir(tie)];
    }
  }
}
