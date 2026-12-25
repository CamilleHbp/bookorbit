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
