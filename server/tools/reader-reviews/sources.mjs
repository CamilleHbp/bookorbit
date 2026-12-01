import { load } from 'cheerio';

function excerpt(html) {
  const $ = load(String(html ?? ''), null, false);
  $('img,script,style,svg,.spoiler').remove();
  $('br,p,div').before(' ');
  const words = $.root()
    .text()
    .replace(/https?:\/\/\S+/g, '')
    .trim()
    .split(/\s+/u);
  if (words.length < 3 || new Set(words.map((w) => w.toLowerCase())).size < 3) return '';
  const text = words.slice(0, 25).join(' ').slice(0, 500);
  return words.length > 25 ? text.replace(/[,;:]$/, '') + '…' : text;
}

function row(id, source, url, author, html, rating) {
  const text = excerpt(html);
  if (!id || !text || !author) return null;
  return {
    id: String(id),
    source,
    url,
    author: author.trim().slice(0, 120),
    kind: 'excerpt',
    text,
    rating: Number(rating) > 0 && Number(rating) <= 5 ? Number(rating) : null,
  };
}

export function fictionLiveTarget(source) {
  if (!source) return null;
  const url = URL.parse(source);
  if (!url) return null;
  const match = /^\/stories\/[^/]+\/([a-zA-Z0-9_-]+)\/?$/.exec(url.pathname);
  if (url.origin !== 'https://fiction.live' || !match) return null;
  const id = match[1];
  return {
    url: 'https://fiction.live/api/anonkun/review/' + id,
    read(body) {
      return JSON.parse(body)
        .filter((r) => r.sid === id && !r.trash)
        .map((r) => row(r._id, 'Fiction.live', url.origin + url.pathname.replace(/\/$/, '') + '/reviews', r.u?.[0]?.n ?? 'Anon', r.b, r.score))
        .filter(Boolean);
    },
  };
}

function titleWords(title) {
  return String(title ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function goodreadsTarget({ title, goodreadsId, isbn }) {
  const id = /^\d+$/.test(goodreadsId ?? '') ? goodreadsId : null;
  if (!id && !/^(?:\d{13}|\d{9}[\dX])$/i.test(isbn ?? '')) return null;
  return {
    url: 'https://www.goodreads.com/book/' + (id ? 'show/' + id : 'isbn/' + isbn),
    read(body) {
      const $ = load(body);
      const visible = titleWords($('h1[data-testid="bookTitle"], h1.Text__title1').first().text());
      if (!visible) throw new Error('Book title unavailable');
      const expected = titleWords(title);
      if (!expected || expected !== visible) return [];
      return $('article.ReviewCard')
        .toArray()
        .flatMap((card) => {
          const review = $(card);
          if (review.find('[class*="Spoiler"], [data-testid*="spoiler" i]').length) return [];
          const url = review.find('a[href*="/review/show/"]').attr('href');
          const match = /^https:\/\/www\.goodreads\.com\/review\/show\/(\d+)/.exec(url ?? '');
          if (!match) return [];
          const rating = review
            .find('[aria-label*="out of 5"]')
            .first()
            .attr('aria-label')
            ?.match(/([1-5]) out of 5/)?.[1];
          const result = row(
            match[1],
            'Goodreads',
            'https://www.goodreads.com/review/show/' + match[1],
            review.find('[data-testid="name"]').text(),
            review.find('.ReviewText .Formatted').first().html(),
            rating,
          );
          return result ? [result] : [];
        });
    },
  };
}
