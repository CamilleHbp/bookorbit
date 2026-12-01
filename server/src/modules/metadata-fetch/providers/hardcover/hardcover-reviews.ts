import { load } from 'cheerio';
import type { ReaderReview } from '@bookorbit/types';

export const HARDCOVER_REVIEWS_QUERY = `
  query PublicReaderReviews($slugs: [String!]!, $isbns: [String!]!) {
    books(limit: 100, where: { _or: [
      { slug: { _in: $slugs } },
      { editions: { _or: [{isbn_13: {_in: $isbns}}, {isbn_10: {_in: $isbns}}] } }
    ] }) {
      slug
      editions(where: { _or: [{isbn_13: {_in: $isbns}}, {isbn_10: {_in: $isbns}}] }) { isbn_13 isbn_10 }
      user_books(limit: 50, order_by: [{reviewed_at: desc_nulls_last}, {id: desc}], where: {
        has_review: {_eq: true}, review_has_spoilers: {_eq: false}, privacy_setting_id: {_eq: 1}
      }) { id review rating user { username } }
    }
  }`;

export interface HardcoverReviewedBook {
  slug: string;
  editions: { isbn_13: string | null; isbn_10: string | null }[];
  user_books: { id: number; review: string | null; rating: number | null; user: { username: string } | null }[];
}

export function matchHardcoverReviews(books: HardcoverReviewedBook[], slug: string | null, isbn: string | null): ReaderReview[] {
  const candidates = slug
    ? books.filter((b) => b.slug === slug)
    : books.filter((b) => isbn && b.editions.some((e) => e.isbn_13 === isbn || e.isbn_10 === isbn));
  if (candidates.length !== 1) return [];
  const book = candidates[0];
  return book.user_books.flatMap((review) => {
    const author = review.user?.username;
    if (!review.review || !author) return [];
    const $ = load(review.review, null, false);
    $('script,style,img,svg').remove();
    $('br,p,li,div').before(' ');
    const words = $.root()
      .text()
      .replace(/https?:\/\/\S+/g, '')
      .trim()
      .split(/\s+/u);
    if (words.length < 3) return [];
    const text = words.slice(0, 25).join(' ').slice(0, 500) + (words.length > 25 ? '…' : '');
    return [
      {
        id: String(review.id),
        author,
        source: 'Hardcover',
        url: 'https://hardcover.app/books/' + encodeURIComponent(book.slug) + '/reviews',
        kind: 'excerpt' as const,
        text,
        rating: review.rating || null,
      },
    ];
  });
}
