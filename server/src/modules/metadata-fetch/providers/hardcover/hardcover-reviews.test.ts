import { describe, expect, it } from 'vitest';
import { matchHardcoverReviews, type HardcoverReviewedBook } from './hardcover-reviews';

const book: HardcoverReviewedBook = {
  slug: 'test-title',
  editions: [{ isbn_13: '9781234567890', isbn_10: null }],
  user_books: [{ id: 8, user: { username: 'reader' }, review: '<p>I liked the dialogue.</p><img src="pic"><script>private()</script>', rating: 4.5 }],
};

describe('public reader review matching', () => {
  it('requires an exact slug or an unambiguous edition identifier', () => {
    expect(matchHardcoverReviews([book], 'another-book', '9781234567890')).toEqual([]);
    expect(matchHardcoverReviews([book, { ...book, slug: 'other' }], null, '9781234567890')).toEqual([]);
    expect(matchHardcoverReviews([book], null, '9781234567890')[0]).toMatchObject({
      kind: 'review',
      author: 'reader',
      text: 'I liked the dialogue.',
      rating: 4.5,
    });
  });

  it('preserves attribution and limits long reviews to an excerpt', () => {
    const long = { ...book, user_books: [{ ...book.user_books[0], review: 'A reader opinion. '.repeat(180) }] };
    const [review] = matchHardcoverReviews([long], book.slug, null);
    expect(review.kind).toBe('excerpt');
    expect(review.text.length).toBeGreaterThan(750);
    expect(review.text.length).toBeLessThan(1600);
    expect(review.text).toContain('\n\n');
    expect(review.url).toContain('/test-title/reviews');
  });
});
