import {
  type SeriesGapPosition,
  type SeriesUnit,
  type SeriesUnitClass,
  compareSeriesRuns,
  isUnplacedInSeries,
  seriesRunOf,
  seriesUnitClass,
} from '@bookorbit/types';

import { MAX_SERIES_TOTAL_BOOKS, normalizeSeriesTotalBooks } from '../../../common/utils/series-total-books.utils';

export function wholeSeriesVolume(index: string | null): number | null {
  return index !== null && /^\d+(?:\.0+)?$/.test(index) ? Number(index) : null;
}

type Coverage = readonly (readonly number[] | undefined)[];

function inspectVolumes(
  indices: (string | null)[],
  bookCount: number,
  expectedBookCount: number | null,
  coverage: Coverage,
): { present: Set<number>; from: number; to: number } | undefined {
  const present = new Set<number>();
  let min = Infinity;
  let max = -Infinity;
  let positionedBooks = 0;

  function remember(volume: number) {
    present.add(volume);
    min = Math.min(min, volume);
    max = Math.max(max, volume);
  }

  for (const [position, index] of indices.entries()) {
    const whole = wholeSeriesVolume(index);
    const covered = coverage[position] ?? [];
    if (whole !== null) remember(whole);
    for (const volume of covered) remember(volume);
    if (whole !== null || covered.length > 0) positionedBooks++;
  }

  if (present.size === 0 || min < 1 || max > MAX_SERIES_TOTAL_BOOKS) return undefined;

  // A total can name missing endpoints only when all held books have positions and fit in it.
  const expected = normalizeSeriesTotalBooks(expectedBookCount);
  if (expected !== undefined && positionedBooks === bookCount && max <= expected) {
    return { present, from: 1, to: expected };
  }
  return { present, from: min, to: max };
}

export function computeSeriesGaps(
  indices: (string | null)[],
  bookCount: number,
  expectedBookCount: number | null,
  coverage: Coverage = [],
): number[] {
  const volumes = inspectVolumes(indices, bookCount, expectedBookCount, coverage);
  if (!volumes) return [];
  const gaps: number[] = [];
  for (let volume = volumes.from; volume <= volumes.to; volume++) {
    if (!volumes.present.has(volume)) gaps.push(volume);
  }
  return gaps;
}

export function resolveLadderRange(
  indices: (string | null)[],
  bookCount: number,
  expectedBookCount: number | null,
  coverage: Coverage = [],
): { from: number; to: number } | undefined {
  const volumes = inspectVolumes(indices, bookCount, expectedBookCount, coverage);
  return volumes && { from: volumes.from, to: volumes.to };
}

export type SeriesClassGaps = {
  /** The class the volume ladder runs on: volumes, or chapters in a series that has no volumes. */
  ladderClass: SeriesUnitClass;
  /** Missing numbers of the ladder class; only volumes use the expected total. Empty for a chapter ladder with several runs. */
  gaps: number[];
  /**
   * Missing chapter or issue numbers between the lowest and highest owned. Empty when the numbers
   * restart in several runs, where a bare number cannot say which run it is missing from.
   */
  chapterGaps: number[];
  /** Missing chapters and issues with their run, run by run. */
  chapterGapPositions: SeriesGapPosition[];
};

/**
 * Whether the series reads as chapters or issues only. Books with neither a unit nor a number, such
 * as specials, are no volumes of their own, so they do not turn it into a series of two kinds.
 */
export function hasOnlyChapters(members: readonly SeriesGapMember[]): boolean {
  let chapters = false;
  for (const member of members) {
    if (seriesUnitClass(member.unit) === 'chapter') chapters = true;
    else if (!isUnplacedInSeries(member)) return false;
  }
  return chapters;
}

/**
 * Gaps per unit class. A volume and a chapter never share a number line, so v1-10 with c80-100
 * misses nothing, and each run of chapters or issues is a number line of its own, so v2 #1-#3 with
 * v3 #1 misses nothing either. Mirrors `seriesHasGapsSql`: a series has gaps when either line does.
 */
export function computeSeriesClassGaps(members: readonly SeriesGapMember[], expectedBookCount: number | null): SeriesClassGaps {
  const chapters = members.filter((member) => seriesUnitClass(member.unit) === 'chapter');
  const runs = splitSeriesRuns(chapters);
  const chapterGapPositions = runs.flatMap(({ run, members: inRun }) =>
    computeSeriesGaps(numberedIndices(inRun), inRun.length, null).map((index) => ({ index, volumeIndex: run })),
  );
  const chapterGaps = runs.length > 1 ? [] : chapterGapPositions.map((position) => position.index);
  if (hasOnlyChapters(members)) return { ladderClass: 'chapter', gaps: chapterGaps, chapterGaps, chapterGapPositions };
  const volumes = members.filter((member) => seriesUnitClass(member.unit) === 'volume');
  return {
    ladderClass: 'volume',
    gaps: computeSeriesGaps(
      volumes.map((m) => m.seriesIndex),
      volumes.length,
      expectedBookCount,
      volumes.map((m) => m.coveredVolumes),
    ),
    chapterGaps,
    chapterGapPositions,
  };
}

export type SeriesGapMember = { coveredVolumes?: number[]; seriesIndex: string | null; unit: SeriesUnit | null; volumeIndex?: string | null };

/**
 * Members split by the run their numbers restart in, in run order, with chapters that name no volume
 * last. Volumes and unclassified books are never in a run, so a volume line is always one group.
 */
export function splitSeriesRuns<T extends SeriesGapMember>(members: readonly T[]): { run: string | null; members: T[] }[] {
  const byRun = new Map<string | null, T[]>();
  for (const member of members) {
    const run = seriesRunOf(member.unit, member.volumeIndex);
    const list = byRun.get(run);
    if (list) list.push(member);
    else byRun.set(run, [member]);
  }
  return [...byRun.entries()].sort(([a], [b]) => compareSeriesRuns(a, b)).map(([run, inRun]) => ({ run, members: inRun }));
}

function numberedIndices(members: readonly SeriesGapMember[]): string[] {
  return members.map((member) => member.seriesIndex).filter((index): index is string => index !== null);
}
