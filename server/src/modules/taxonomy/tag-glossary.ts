import type { TagDescriptionUpdate } from '@bookorbit/types';
import { randomUUID } from 'node:crypto';
import { ConflictException, ServiceUnavailableException, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { storageConfig } from '../../config/config';

@Injectable()
export class TagGlossary implements OnModuleInit {
  private writable = false;
  private queue = Promise.resolve();
  private descriptions = new Map<string, string>();

  constructor(@Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>) {}

  async onModuleInit(): Promise<void> {
    this.writable = false;
    try {
      const file = join(this.storage.appDataPath, 'tag-descriptions.json');
      const data: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError();
      this.descriptions.clear();
      for (const [name, text] of Object.entries(data)) {
        if (typeof text === 'string' && text.trim()) this.descriptions.set(name, text.trim());
      }
      this.writable = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') this.writable = true;
      else {
        new Logger(TagGlossary.name).warn('[tag-glossary] [fail] - Could not load tag descriptions');
      }
    }
  }

  update(update: TagDescriptionUpdate): Promise<void> {
    const pending = this.queue.then(() => this.persist(update));
    this.queue = pending.catch(() => undefined);
    return pending;
  }

  private async persist({ name, description, previous }: TagDescriptionUpdate) {
    if (!this.writable) throw new ServiceUnavailableException('Glossary unavailable');
    if ((this.get(name) ?? '') !== previous) throw new ConflictException('Description changed');
    const next = new Map(this.descriptions);
    if (description.trim()) next.set(name, description.trim());
    else next.delete(name);
    const file = join(this.storage.appDataPath, 'tag-descriptions.json');
    const temp = file + '.' + randomUUID();
    try {
      await writeFile(temp, JSON.stringify(Object.fromEntries(next), null, 2), { mode: 0o600, flag: 'wx' });
      await rename(temp, file);
      this.descriptions = next;
    } catch {
      await unlink(temp).catch(() => undefined);
      throw new ServiceUnavailableException('Could not save tag description');
    }
  }

  get(name: string): string | undefined {
    return this.descriptions.get(name);
  }
}
