export const MAX_READER_REVIEWS = 50;

export interface ReaderReview {
  id: string;
  author: string;
  source: string;
  url: string;
  kind: "summary" | "excerpt" | "review";
  text: string;
  spoilerText?: string;
  rating: number | null;
}

export interface ReaderReviewStats {
  count: number;
  average: number | null;
}

export type ReaderReviewInput = Pick<ReaderReview, "author" | "text" | "url">;
