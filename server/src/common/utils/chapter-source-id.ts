// The final timestamp is the end of a fiction.live API range and moves when the chapter grows.
export function chapterSourceId(url: string | undefined) {
  const royalRoad = /^https?:\/\/(?:www\.)?royalroadl?\.com\/fiction(?:\/\d+\/[^/?#]+)?\/chapter\/(\d+)(?:[/?#]|$)/i.exec(url ?? '');
  if (royalRoad) return `https://www.royalroad.com/fiction/chapter/${royalRoad[1]}`;
  return url?.replace(/^(https:\/\/fiction\.live\/api\/anonkun\/chapters\/[\w-]+\/\d+)\/\d+\/?$/, '$1/');
}
