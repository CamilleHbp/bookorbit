import { IsString, IsUrl, Matches, MaxLength } from 'class-validator';
import type { ReaderReviewInput } from '@bookorbit/types';

export class SaveReaderReviewDto implements ReaderReviewInput {
  @IsString() @Matches(/\S/) @MaxLength(200) author!: string;
  @IsString() @Matches(/\S/) @MaxLength(100000) text!: string;
  @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true }) @MaxLength(8192) url!: string;
}
