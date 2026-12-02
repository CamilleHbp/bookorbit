import { load } from 'cheerio';
import type { ReaderReview } from '@bookorbit/types';

export function reviewParagraphs(html: string): string[] {
  const $ = load(html, null, false);
  $('script,style,img,video,audio,svg,iframe,.spoiler').remove();
  $('br').replaceWith('\n');
  $('p,div,li,blockquote,h1,h2,h3,h4').after('\n\n');
  return $.root()
    .text()
    .split(/\n\s*\n/u)
    .map((text) => text.replace(/\s+/gu, ' ').trim())
    .filter(Boolean);
}

export function presentReviewText(html: string): Pick<ReaderReview, 'kind' | 'text'> | null {
  const text = reviewParagraphs(html).join('\n\n');
  return text ? { kind: 'review', text } : null;
}

/** A text fragment locates the passage on sites that expose reviews together on one page. */
export function reviewTextFragment(url: string, text: string): string {
  const phrase = text.trim().split(/\s+/u).slice(0, 8).join(' ').slice(0, 120);
  return url + '#:~:text=' + encodeURIComponent(phrase).replace(/-/g, '%2D');
}
