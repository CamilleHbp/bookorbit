import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Inject, Injectable, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import type { ReadingEntry, ReadingEdition, ReadingStep } from '@bookorbit/types';
import { and, eq, sql, inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB } from '../../db';
import type * as schema from '../../db/schema';
import { bookFiles, books, bookMetadata, collectionBooks as cb, readingStepProgress as progress } from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryService } from '../library/library.service';
import { EpubService } from '../reader/epub/epub.service';
import { CollectionService } from './collection.service';
import { boundary, contents, pdfContents } from './reading-edition';
import type { StepEdit, StepProgress } from './reading-order.dto';

@Injectable()
export class ReadingOrderService {
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly collections: CollectionService,
    private readonly libraries: LibraryService,
    private readonly epub: EpubService,
  ) {}
  private async scope(id: number, user: RequestUser) {
    await this.collections.assertReadable(id, user);
    return and(
      eq(cb.collectionId, id),
      inArray(books.libraryId, await this.libraries.findAccessibleLibraryIds(user)),
      await this.collections.buildViewerBookWhere(user),
    );
  }
  private version = sql<string>`coalesce(${bookFiles.sha256},${bookFiles.fileHash},concat(${bookFiles.sizeBytes},'/',extract(epoch from ${bookFiles.mtime})))`;
  async list(id: number, user: RequestUser, offset: number, book?: number): Promise<ReadingEntry[]> {
    if (offset < 0 || offset > 1000000) throw new BadRequestException();
    const where = await this.scope(id, user);
    const stepId = sql<string>`coalesce(item->>'id','book-'||${cb.bookId})`;
    const rows = await this.db
      .select({
        bookId: books.id,
        title: bookMetadata.title,
        fileId: bookFiles.id,
        format: bookFiles.format,
        version: this.version,
        step: sql<ReadingStep | null>`item`,
        id: stepId,
        position: sql<number>`coalesce((item->>'position')::double precision,${cb.position})`,
        resume: progress.resume,
        done: progress.done,
      })
      .from(cb)
      .innerJoin(books, eq(cb.bookId, books.id))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .leftJoin(sql`lateral jsonb_array_elements(${cb.steps}) as entries(item)`, sql`true`)
      .leftJoin(bookFiles, and(eq(bookFiles.bookId, books.id), eq(bookFiles.id, sql`coalesce((item->>'fileId')::int,${books.primaryFileId})`)))
      .leftJoin(progress, and(eq(progress.collectionId, id), eq(progress.stepId, stepId), eq(progress.userId, user.id)))
      .where(and(where, book === undefined ? undefined : eq(books.id, book)))
      .orderBy(sql`coalesce((item->>'position')::double precision,${cb.position})`, stepId)
      .limit(101)
      .offset(offset);
    return rows.map((r) => ({
      id: r.id,
      bookId: r.bookId,
      title: r.title ?? 'Untitled',
      format: r.format ?? '',
      position: Number(r.position),
      fileId: r.fileId ?? r.step?.fileId ?? 0,
      firstTitle: r.step?.firstTitle,
      lastTitle: r.step?.lastTitle,
      stopTitle: r.step?.stopTitle,
      label: r.step?.label ?? '',
      instructions: r.step?.instructions ?? '',
      start: r.step?.start ?? '',
      end: r.step?.end ?? '',
      until: r.step?.until ?? '',
      version: r.version,
      missing: !r.fileId || !!(r.step?.version && r.step.version !== r.version),
      resume: r.resume ?? '',
      done: r.done ?? false,
    }));
  }
  async editions(id: number, user: RequestUser, bookId: number, fileId?: number) {
    const rows = await this.db
      .select({ fileId: bookFiles.id, format: bookFiles.format, version: this.version, path: bookFiles.absolutePath })
      .from(cb)
      .innerJoin(books, eq(cb.bookId, books.id))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .innerJoin(bookFiles, eq(bookFiles.bookId, books.id))
      .where(
        and(
          await this.scope(id, user),
          eq(books.id, bookId),
          eq(bookFiles.role, 'content'),
          inArray(bookFiles.format, ['epub', 'pdf']),
          fileId === undefined ? undefined : eq(bookFiles.id, fileId),
        ),
      );
    const result: ReadingEdition[] = [];
    for (const r of rows) {
      const data =
        fileId === undefined
          ? { pages: 0, chapters: [] }
          : r.format === 'epub'
            ? { pages: 0, chapters: contents(await this.epub.getBookInfo(bookId, r.fileId, user)) }
            : await pdfContents(await readFile(r.path));
      result.push({ fileId: r.fileId, version: r.version, format: r.format!, ...data });
    }
    return result;
  }
  async edit(id: number, user: RequestUser, d: StepEdit) {
    await this.collections.getWritableCollectionOrThrow(id, user);
    const [ed] = await this.editions(id, user, d.bookId, d.fileId);
    if (!d.remove && (!ed || ed.version !== d.version)) throw new ConflictException('Reload this edition');
    const scope = await this.scope(id, user);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ steps: cb.steps, position: cb.position, fileId: books.primaryFileId })
        .from(cb)
        .innerJoin(books, eq(books.id, cb.bookId))
        .innerJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
        .where(and(scope, eq(books.id, d.bookId)))
        .for('update', { of: cb });
      if (!row) throw new NotFoundException();
      const steps = row.steps.length
        ? row.steps
        : [
            {
              id: 'book-' + d.bookId,
              position: row.position,
              fileId: row.fileId!,
              start: '',
              end: '',
              until: '',
              version: '',
              label: '',
              instructions: '',
            },
          ];
      const i = steps.findIndex((s) => s.id === d.id);
      if (i < 0) throw new ConflictException('Reload this reading order');
      if (d.remove) {
        steps.splice(i, 1);
      } else {
        const step = {
          id: d.add ? randomUUID() : d.id,
          fileId: d.fileId,
          version: ed.version,
          start: d.start,
          end: d.end,
          until: boundary(ed, d.start, d.end),
          firstTitle: ed.chapters.find((c) => c.href === d.start)?.label,
          lastTitle: ed.chapters.find((c) => c.href === d.end)?.label,
          stopTitle: d.end ? ed.chapters[ed.chapters.findIndex((c) => c.href === d.end) + 1]?.label : undefined,
          label: d.label.trim(),
          instructions: d.instructions.trim(),
          position: d.position,
        };
        if (d.add) {
          if (steps.length >= 100) throw new BadRequestException('Too many entries for this book');
          steps.push(step);
        } else {
          const prev = steps[i];
          if (prev.start !== step.start || prev.end !== step.end || prev.fileId !== step.fileId || (prev.version && prev.version !== step.version))
            step.id = randomUUID();
          steps[i] = step;
        }
      }
      await tx
        .update(cb)
        .set({ steps })
        .where(and(eq(cb.collectionId, id), eq(cb.bookId, d.bookId)));
    });
  }
  async save(id: number, user: RequestUser, d: StepProgress) {
    const step = (await this.list(id, user, 0, d.bookId)).find((s) => s.id === d.id);
    if (!step || step.missing) throw new NotFoundException();
    if (d.resume && !(step.format === 'pdf' ? /^[1-9]\d{0,7}$/.test(d.resume) : /^epubcfi\([^<>]+\)$/.test(d.resume)))
      throw new BadRequestException();
    const value = { resume: d.resume, done: d.done };
    await this.db
      .insert(progress)
      .values({ ...value, userId: user.id, collectionId: id, stepId: d.id })
      .onConflictDoUpdate({ target: [progress.userId, progress.collectionId, progress.stepId], set: value });
  }
}
