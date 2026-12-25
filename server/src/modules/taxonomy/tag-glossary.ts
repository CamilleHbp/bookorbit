import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { storageConfig } from '../../config/config';

@Injectable()
export class TagGlossary implements OnModuleInit {
  private readonly descriptions = new Map<string, string>();

  constructor(@Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>) {}

  async onModuleInit(): Promise<void> {
    try {
      const file = join(this.storage.appDataPath, 'tag-descriptions.json');
      const data: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError();
      for (const [name, text] of Object.entries(data)) {
        if (typeof text === 'string' && text.trim()) this.descriptions.set(name, text.trim());
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        new Logger(TagGlossary.name).warn('[tag-glossary] [fail] - Could not load tag descriptions');
      }
    }
  }

  get(name: string): string | undefined {
    return this.descriptions.get(name);
  }
}
