import { load } from 'cheerio';
import type { ReaderReview } from '@bookorbit/types';

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' });

export function reviewParagraphs(html: string): string[] {
  const $ = load(html, null, false);
  $('script,style,img,video,audio,svg,iframe,.spoiler').remove();
  $('br').replaceWith('\n');
  $('p,div,li,blockquote,h1,h2,h3,h4').after('\n\n');
  return $.root()
    .text()
    .split(/\n\s*\n/u)
    .map((text) =>
      text
        .replace(/https?:\/\/\S+/gu, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter(Boolean);
}

/** Keep short opinions intact. For a long review, show complete passages from across the piece. */
export function presentReviewText(html: string): Pick<ReaderReview, 'kind' | 'text'> | null {
  const paragraphs = reviewParagraphs(html);
  const text = paragraphs.join('\n\n');
  if (text.length < 5) return null;
  if (text.length <= 1350) return { kind: 'review', text };

  const units = paragraphs.flatMap((p) => Array.from(sentences.segment(p), (s) => s.segment.trim()));
  const selected: string[] = [];
  // The opening, development and conclusion often qualify one another. Keep the original order.
  for (let third = 0; third < 3; third++) {
    const group = units.slice(Math.floor((third * units.length) / 3), Math.floor(((third + 1) * units.length) / 3));
    if (third === 2) group.reverse();
    const passage: string[] = [];
    let length = 0;
    for (const sentence of group) {
      if (sentence.length > 700) continue;
      if (length && length + sentence.length > 520) break;
      passage.push(sentence);
      length += sentence.length + 1;
    }
    if (third === 2) passage.reverse();
    if (passage.length) selected.push(passage.join(' '));
  }
  if (selected.length) return { kind: 'excerpt', text: selected.join('\n\n') };
  // Some readers post a single unpunctuated paragraph. Keep the preview on a word boundary.
  return {
    kind: 'excerpt',
    text:
      text
        .slice(0, 1150)
        .replace(/\s+\S*$/u, '')
        .trimEnd() + '…',
  };
}

/** A text fragment locates the passage on sites that expose reviews together on one page. */
export function reviewTextFragment(url: string, text: string): string {
  const phrase = text.trim().split(/\s+/u).slice(0, 8).join(' ').slice(0, 120);
  return url + '#:~:text=' + encodeURIComponent(phrase).replace(/-/g, '%2D');
}
