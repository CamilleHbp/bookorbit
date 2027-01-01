import { IsBoolean, IsString, Length } from 'class-validator';
import type { AuthorAliasChange } from '@bookorbit/types';

export class AuthorAliasDto implements AuthorAliasChange {
  @IsString()
  @Length(1, 500)
  name!: string;

  @IsBoolean()
  linked!: boolean;
}
