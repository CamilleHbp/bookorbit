export const MAX_READER_REVIEWS = 50;

export interface ReaderReview {
  id: string;
  author: string;
  source: string;
  url: string;
  kind: "summary" | "excerpt";
  text: string;
  rating: number | null;
}
