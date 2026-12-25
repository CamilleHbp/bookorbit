import type { TagDescriptionUpdate } from '@bookorbit/types';
import { IsString, Matches, MaxLength } from 'class-validator';

export class TagDescriptionDto implements TagDescriptionUpdate {
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  name!: string;

  @IsString()
  @MaxLength(2000)
  description!: string;

  @IsString()
  @MaxLength(2000)
  previous!: string;
}
