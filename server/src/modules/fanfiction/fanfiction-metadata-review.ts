import { isDeepStrictEqual } from 'node:util';
import type { FanfictionJob, FanfictionMetadataField, FanfictionMetadataValues } from '@bookorbit/types';

export const storyTags = (tags: string[]) => [...new Set(tags.map((tag) => tag.trim().slice(0, 200)).filter(Boolean))].sort();

export function storyTagChanges(current: string[], incoming: string[], managed: string[]) {
  const present = new Set(storyTags(current));
  const remote = new Set(storyTags(incoming));
  return {
    added: [...remote].filter((tag) => !present.has(tag)),
    removed: storyTags(managed).filter((tag) => present.has(tag) && !remote.has(tag)),
  };
}

export function withoutExcludedTags<T extends FanfictionMetadataValues>(metadata: T, excludedTags: string[]): T {
  if (!excludedTags.length) return metadata;
  const excluded = new Set(excludedTags);
  return { ...metadata, tags: metadata.tags.filter((tag) => !excluded.has(tag)) };
}

// A linked edition can predate our source history. Its first safe check
// records the website values without treating local curation as a change.
export function storyMetadataBaseline<T extends FanfictionMetadataValues>(
  previous: T | undefined,
  incoming: T,
  safeScheduledCheck: boolean,
  pending: boolean,
) {
  return previous ?? (safeScheduledCheck && !pending ? incoming : undefined);
}

export function planStoryMetadata(
  current: FanfictionMetadataValues,
  incoming: FanfictionMetadataValues,
  managed: string[],
  locked: string[],
  previous?: FanfictionMetadataValues,
  tagPolicy: 'review' | 'automatic' = 'review',
) {
  const fields: FanfictionMetadataField[] = [];
  const values = { ...current, tags: managed };
  for (const field of ['title', 'description', 'authors'] as const) {
    if (
      incoming[field] === undefined ||
      locked.includes(field) ||
      JSON.stringify(current[field]) === JSON.stringify(incoming[field]) ||
      (previous && JSON.stringify(previous[field]) === JSON.stringify(incoming[field]))
    )
      continue;
    if (previous && JSON.stringify(current[field]) === JSON.stringify(previous[field])) Object.assign(values, { [field]: incoming[field] });
    else fields.push(field);
  }
  const baseline = storyTags(previous?.tags ?? managed);
  const remote = storyTags(incoming.tags);
  if (!locked.includes('tags') && JSON.stringify(baseline) !== JSON.stringify(remote)) {
    const changes = storyTagChanges(current.tags, remote, managed);
    if (tagPolicy === 'automatic' || (!changes.added.length && !changes.removed.length)) values.tags = remote;
    else fields.push('tags');
  }
  return { fields, values };
}

export function changedStoryMetadata(current: FanfictionMetadataValues, incoming: FanfictionMetadataValues, previous?: FanfictionMetadataValues) {
  const fields: FanfictionMetadataField[] = ['title', 'description', 'authors', 'tags'];
  const value = (metadata: FanfictionMetadataValues, field: FanfictionMetadataField) =>
    field === 'tags'
      ? JSON.stringify([...new Set(metadata.tags.map((tag) => tag.trim().slice(0, 200)).filter(Boolean))].sort())
      : JSON.stringify(metadata[field]);
  return fields.filter(
    (field) =>
      incoming[field] !== undefined &&
      value(current, field) !== value(incoming, field) &&
      (!previous || value(previous, field) !== value(incoming, field)),
  );
}

// A completed check only needs a new source snapshot when the website changed.
// Leave the previous preview available to the history query across no-op checks.
export function compactStoryReceipt(result: NonNullable<FanfictionJob['result']>) {
  if (!result.revisionId || result.metadataReview || !result.preparedUpdate?.metadataApplied) return result;
  const receipt = { ...result };
  if (result.noChange && result.preview && isDeepStrictEqual(result.preview, result.preparedUpdate.baseline)) delete receipt.preview;
  delete receipt.preparedUpdate;
  return receipt;
}
