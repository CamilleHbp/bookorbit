import type { SQL } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';

import * as schema from '../../db/schema';
import { TaxonomyRepository } from './taxonomy.repository';

const dialect = new PgDialect();
const render = (fragment: SQL) => dialect.sqlToQuery(fragment);

// A real drizzle instance over a client that is never asked to connect: `.toSQL()` renders the
// queries the repository builds without a database.
function makeRepo() {
  const db = drizzle({ client: {} as never, schema });
  return { repo: new TaxonomyRepository(db as never), db };
}

describe('TaxonomyRepository', () => {
  it('counts unique books under the real parent genre before pagination', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const repo = new TaxonomyRepository(drizzle({ client: { query } as never, schema }) as never);
    await repo.findPage({
      kind: 'genre',
      groupTags: true,
      userId: 7,
      visibility: { libraryIds: [4] },
      page: 0,
      size: 10,
      sort: 'name',
      order: 'asc',
    });
    const [config] = query.mock.calls[0];
    expect(config.text).toContain('count(distinct "books"."id")');
    expect(config.text).toContain('group by coalesce("parent_genre"."name", "genres"."name")');
    expect(config.text).toContain('left join "genres" "parent_genre"');
  });

  it('groups the next level before pagination with a literal prefix and visible books only', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const repo = new TaxonomyRepository(drizzle({ client: { query } as never, schema }) as never);
    await repo.findPage({
      kind: 'tag',
      groupTags: true,
      tagParent: 'web_%.sf',
      userId: 7,
      visibility: { libraryIds: [4] },
      page: 0,
      size: 50,
      sort: 'name',
      order: 'asc',
    });
    const [config, args] = query.mock.calls[0];
    expect(config.text).toContain('group by array_to_string');
    expect(config.text).toContain('[1:3]');
    expect(config.text).toContain('starts_with("tags"."name",');
    expect(config.text).toContain('"books"."library_id" in');
    expect(config.text).toContain('count(distinct "books"."id")');
    expect(args).toContain('web_%.sf.');
    expect(args).toContain(4);
  });

  it('builds a membership clause against the junction of the requested kind', () => {
    const { repo } = makeRepo();

    const genre = render(repo.membershipClause('genre', 5));
    const tag = render(repo.membershipClause('tag', 5));

    expect(genre.sql).toContain('child.id=root.id');
    expect(genre.sql).toContain("starts_with(replace(lower(child.name), ' ', '-'), replace(lower(root.name), ' ', '-') || '.')");
    expect(genre.params).toEqual([5]);
    expect(tag.sql).toContain('"book_tags"."tag_id" = $1');
  });

  it('skips the database for a viewer with no libraries', async () => {
    const { repo, db } = makeRepo();
    const select = vi.spyOn(db, 'select');

    await expect(repo.countTags({ libraryIds: [] })).resolves.toEqual({ tags: 0, tagGroups: 0 });
    await expect(repo.countVisible('genre', { libraryIds: [] })).resolves.toBe(0);
    await expect(repo.findLibraryCounts('genre', 1, { libraryIds: [] })).resolves.toEqual([]);
    await expect(repo.countWorks('genre', 1, { libraryIds: [] })).resolves.toBe(0);
    await expect(repo.hasVisibleBooks('genre', 1, { libraryIds: [] })).resolves.toBe(false);
    await expect(repo.findSimilar('tag', { id: 1, name: 'x' }, { libraryIds: [] }, 10)).resolves.toEqual([]);
    await expect(repo.findCoverBookIds('tag', [], { libraryIds: [1] })).resolves.toEqual(new Map());
    expect(select).not.toHaveBeenCalled();
  });

  it('counts names over visible books and groups covers per name', async () => {
    const { repo, db } = makeRepo();
    const execute = vi.spyOn(db, 'execute').mockResolvedValue({
      rows: [
        { entityId: 3, bookId: 30 },
        { entityId: 3, bookId: 31 },
        { entityId: 4, bookId: 40 },
      ],
    } as never);

    const covers = await repo.findCoverBookIds('genre', [3, 4], { libraryIds: [1, 2] });

    expect(covers).toEqual(
      new Map([
        [3, [30, 31]],
        [4, [40]],
      ]),
    );
    const query = render(execute.mock.calls[0][0] as SQL);
    expect(query.sql).toContain('cross join lateral');
    expect(query.sql).toContain('"books"."library_id" in ($3, $4)');
    expect(query.sql).toMatch(/limit \$\d+/);
    expect(query.params).toEqual([3, 4, 1, 2, 3]);
  });
});
