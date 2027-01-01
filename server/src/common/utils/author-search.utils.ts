import { SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { authors } from '../../db/schema';
import { accentInsensitiveIlike } from './accent-insensitive-search.utils';

const alternate = alias(authors, 'alternate_name');

export function matchesAuthorName(pattern: string | SQL): SQL {
  return sql`(${accentInsensitiveIlike(authors.name, pattern)} or ${authors.aliasGroup} in (
    select ${alternate.aliasGroup} from ${authors} as alternate_name
    where ${alternate.aliasGroup} is not null and ${accentInsensitiveIlike(alternate.name, pattern)}
  ))`;
}
