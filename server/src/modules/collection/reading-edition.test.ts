import { PDFDocument } from 'pdf-lib';
import { boundary, contents, pdfContents } from './reading-edition';
import type { EpubBookInfo } from '@bookorbit/types';
describe('Reading order boundaries', () => {
  it('ends a story at the next fragment and rejects missing or reversed chapters', () => {
    const chapters = contents({ toc: { children: ['a', 'b', 'c'].map((label) => ({ label, href: 'part.xhtml#' + label })) } } as EpubBookInfo);
    const edition = { fileId: 1, version: 'v', format: 'epub', pages: 0, chapters };
    expect(boundary(edition, 'part.xhtml#a', 'part.xhtml#b')).toBe('part.xhtml#c');
    expect(() => boundary(edition, 'part.xhtml#b', 'part.xhtml#a')).toThrow();
    expect(() => boundary(edition, 'absent', 'part.xhtml#b')).toThrow();
  });
  it('counts PDF pages from one and includes the end page', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const ed = { fileId: 1, version: 'v', format: 'pdf', ...(await pdfContents(await doc.save())) };
    expect(boundary(ed, '1', '2')).toBe('3');
    for (const p of ['0', '3', '1.5']) expect(() => boundary(ed, '1', p)).toThrow();
  });
});
