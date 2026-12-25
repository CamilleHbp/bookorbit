import { BadRequestException } from '@nestjs/common';
import type { EpubBookInfo, EpubTocItem, ReadingEdition } from '@bookorbit/types';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFString, PDFHexString } from 'pdf-lib';
export function contents(info: EpubBookInfo) {
  const chapters: ReadingEdition['chapters'] = [];
  const seen = new Set<string>();
  function visit(items: EpubTocItem[]) {
    for (const { href, label, children } of items) {
      if (href && !/^(?:[a-z]+:|\/\/)/i.test(href) && !seen.has(href)) {
        chapters.push({ href, label });
        seen.add(href);
      }
      if (children) visit(children);
    }
  }
  visit(info.toc?.children ?? []);
  return chapters.length ? chapters : info.spine.map(({ href }, i) => ({ href, label: 'Section ' + (i + 1) }));
}
export async function pdfContents(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const nums = new Map(pages.map((p, i) => [p.ref.toString(), i + 1]));
  const chapters: ReadingEdition['chapters'] = [];
  const key = PDFName.of;
  const root = doc.catalog.lookupMaybe(key('Outlines'), PDFDict);
  const seen = new Set<PDFDict>();
  function walk(parent: PDFDict, depth: number) {
    if (depth > 32) return;
    let node = parent.lookupMaybe(key('First'), PDFDict);
    while (node && !seen.has(node) && seen.size < 5000) {
      seen.add(node);
      const title = node.lookup(key('Title'));
      const dest = node.lookup(key('Dest')) ?? node.lookupMaybe(key('A'), PDFDict)?.lookup(key('D'));
      const ref = dest instanceof PDFArray ? dest.get(0) : null;
      const page = ref instanceof PDFRef ? nums.get(ref.toString()) : null;
      if (page && (title instanceof PDFString || title instanceof PDFHexString)) chapters.push({ label: title.decodeText(), href: String(page) });
      walk(node, depth + 1);
      node = node.lookupMaybe(key('Next'), PDFDict);
    }
  }
  if (root) walk(root, 0);
  return { pages: pages.length, chapters };
}
export function boundary(ed: ReadingEdition, start: string, end: string) {
  if (!start && !end) return '';
  if (ed.format === 'pdf') {
    if (!/^[1-9]\d*$/.test(start) || !/^[1-9]\d*$/.test(end) || +end < +start || +end > ed.pages)
      throw new BadRequestException('Choose a valid page range');
    return String(+end + 1);
  }
  const first = ed.chapters.findIndex((c) => c.href === start),
    last = ed.chapters.findIndex((c) => c.href === end);
  if (first < 0 || last < first) throw new BadRequestException('Choose a valid chapter range');
  return ed.chapters[last + 1]?.href ?? '';
}
