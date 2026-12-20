import { sql, type SQL } from 'drizzle-orm';

import { seriesUnitRank } from '../common/utils/series-unit.utils';
import { MAX_SERIES_TOTAL_BOOKS } from '../common/utils/series-total-books.utils';
import { bookSeries, bookSeriesMemberships, books } from './schema';

/**
 * A magazine never has gaps: its issues follow dates, and a daily paper's numbers would report
 * hundreds of holes a year.
 *
 * "This series is missing a volume or a chapter", decided in SQL over a query grouped by series
 * that joins `books` through `book_series_memberships` to `book_series`. The Series page's Gaps tab
 * and the `seriesStatus` `hasGaps` book filter both use it, so the two can never disagree about a
 * series.
 *
 * It mirrors `computeSeriesClassGaps` branch for branch. Volumes (with unclassified books) and
 * chapters (with issues) are separate number lines, and each run of chapters or issues is a line of
 * its own, because issue numbers restart in each volume of a comic. On the volume line a provider
 * total is only trusted when every volume is numbered with a plain integer and none of them runs
 * past the total; chapter runs never use one, and without a trusted total only interior holes are
 * knowable.
 *
 * Indices of ten digits or more are treated as unusable rather than cast, which is where this is
 * fractionally stricter than the TypeScript: that function drops them for exceeding the
 * safe-integer range, and either way the line reports no gaps.
 */
export function seriesHasGapsSql(): SQL<boolean> {
  return sql<boolean>`(${bookSeries.kind} = 'books' AND (${volumeLineHasGaps()} OR ${chapterRunsHaveGaps()}))`;
}

function volumeLineHasGaps(): SQL {
  const inLine = sql`${seriesUnitRank(bookSeriesMemberships.seriesUnit)} = 0`;
  const bookCountExpr = sql`count(distinct ${books.id}) FILTER (WHERE ${inLine})`;
  const index = bookSeriesMemberships.seriesIndex;
  const coverage = bookSeriesMemberships.coveredVolumes;
  const whole = sql`CASE WHEN ${index} ~ '^[0-9]+([.]0+)?$' THEN split_part(${index}, '.', 1)::numeric END`;
  const positioned = sql`count(distinct CASE WHEN ${whole} IS NOT NULL OR cardinality(${coverage}) > 0 THEN ${books.id} END) FILTER (WHERE ${inLine})`;
  const invalid = sql`bool_or(${whole} < 1 OR ${whole} > ${MAX_SERIES_TOTAL_BOOKS}) FILTER (WHERE ${inLine})`;
  const owned = sql`range_agg(
      CASE WHEN cardinality(${coverage}) = 0 THEN
        CASE WHEN ${whole} BETWEEN 1 AND ${MAX_SERIES_TOTAL_BOOKS} THEN int4multirange(int4range(${whole}::int, ${whole}::int, '[]')) END
      ELSE (
        SELECT range_agg(int4range(volume, volume, '[]'))
        FROM unnest(${coverage} || (CASE WHEN ${whole} BETWEEN 1 AND ${MAX_SERIES_TOTAL_BOOKS} THEN ARRAY[${whole}::int] ELSE '{}'::int[] END)) AS volumes(volume)
      ) END
    ) FILTER (WHERE ${inLine})`;
  const expected = bookSeries.expectedBookCount;
  const trusted = sql`(${expected} BETWEEN 1 AND ${MAX_SERIES_TOTAL_BOOKS}
      AND ${positioned} = ${bookCountExpr} AND upper(${owned}) - 1 <= ${expected})`;

  return sql<boolean>`COALESCE(
      NOT COALESCE(${invalid}, false) AND NOT (
        ${owned} @> CASE WHEN ${trusted} THEN int4range(1, ${expected}, '[]')
          ELSE int4range(lower(${owned}), upper(${owned})) END
      ), false
    )`;
}

/**
 * Interior holes in any run of the chapter line. The group's chapter rows are gathered into one
 * array and regrouped by run in a subquery, which a single grouped pass cannot do: chapters that
 * name no volume form a run of their own.
 */
function chapterRunsHaveGaps(): SQL {
  const inLine = sql`${seriesUnitRank(bookSeriesMemberships.seriesUnit)} = 1`;
  const rows = sql`jsonb_agg(jsonb_build_array(${bookSeriesMemberships.seriesVolumeIndex}, ${bookSeriesMemberships.seriesIndex}, ${books.id})) FILTER (WHERE ${inLine})`;
  const idx = sql.raw(`(chapter_row->>1)`);
  const book = sql.raw(`(chapter_row->>2)`);
  const intIdx = sql`CASE WHEN ${idx} ~ '^[0-9]{1,9}$' THEN ${idx}::int END`;
  const integerCount = sql`count(distinct CASE WHEN ${idx} ~ '^[0-9]{1,9}$' THEN ${book} END)`;
  const oversizedCount = sql`count(distinct CASE WHEN ${idx} ~ '^[0-9]{10,}$' THEN ${book} END)`;

  return sql`coalesce((
    SELECT bool_or(run_gaps.has_gaps)
    FROM (
      SELECT (
        ${integerCount} >= 2
        AND ${oversizedCount} = 0
        AND min(${intIdx}) >= 1
        AND max(${intIdx}) <= ${MAX_SERIES_TOTAL_BOOKS}
        AND count(distinct ${intIdx}) < (max(${intIdx}) - min(${intIdx}) + 1)
      ) AS has_gaps
      FROM jsonb_array_elements(${rows}) AS chapter_row
      GROUP BY chapter_row->>0
    ) run_gaps
  ), false)`;
}
