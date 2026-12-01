export const MAX_READER_REVIEWS = 50;

export interface ReaderReview {
  id: string;
  author: string;
  source: string;
  url: string;
  kind: "summary" | "excerpt" | "review";
  text: string;
  rating: number | null;
}
