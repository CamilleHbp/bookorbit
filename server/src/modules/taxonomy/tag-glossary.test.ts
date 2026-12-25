import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TagGlossary } from './tag-glossary';

it('loads only nonempty definitions by full tag path and allows a missing file', async () => {
  const appDataPath = await mkdtemp(join(tmpdir(), 'tag-glossary-'));
  try {
    const glossary = new TagGlossary({ appDataPath } as never);
    await glossary.onModuleInit();
    expect(glossary.get('fiction.game')).toBeUndefined();
    await writeFile(
      join(appDataPath, 'tag-descriptions.json'),
      JSON.stringify({ 'fiction.game': ' Game rules shape the story. ', 'other.game': ' ', extra: 5 }),
    );
    await glossary.onModuleInit();
    expect(glossary.get('fiction.game')).toBe('Game rules shape the story.');
    expect(glossary.get('other.game')).toBeUndefined();
    expect(glossary.get('extra')).toBeUndefined();
  } finally {
    await rm(appDataPath, { recursive: true, force: true });
  }
});

it('persists concurrent edits across restarts, rejects stale saves and clears only the chosen path', async () => {
  const appDataPath = await mkdtemp(join(tmpdir(), 'tag-edit-'));
  try {
    const glossary = new TagGlossary({ appDataPath } as never);
    await glossary.onModuleInit();
    const update = { name: 'fantasy.game', description: ' Game ', previous: '' };
    await Promise.all([glossary.update(update), glossary.update({ ...update, name: 'fantasy', description: 'Parent' })]);
    await expect(glossary.update(update)).rejects.toThrow('Description changed');
    const reloaded = new TagGlossary({ appDataPath } as never);
    await reloaded.onModuleInit();
    expect(reloaded.get(update.name)).toBe('Game');
    await reloaded.update({ ...update, previous: 'Game', description: '' });
    expect(reloaded.get(update.name)).toBeUndefined();
    expect(reloaded.get('fantasy')).toBe('Parent');
  } finally {
    await rm(appDataPath, { recursive: true, force: true });
  }
});
