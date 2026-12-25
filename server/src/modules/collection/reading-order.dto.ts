import { IsBoolean, IsInt, IsNumber, IsOptional, IsString, MaxLength, Min, Max } from 'class-validator';
export class StepEdit {
  @IsInt() @Min(1) bookId!: number;
  @IsInt() @Min(1) fileId!: number;
  @IsString() @MaxLength(100) version!: string;
  @IsString() @MaxLength(100) id!: string;
  @IsString() @MaxLength(200) label!: string;
  @IsString() @MaxLength(1200) instructions!: string;
  @IsString() @MaxLength(4096) start!: string;
  @IsString() @MaxLength(4096) end!: string;
  @IsNumber() @Min(0) @Max(Number.MAX_SAFE_INTEGER) position!: number;
  @IsOptional() @IsBoolean() remove?: boolean;
  @IsOptional() @IsBoolean() add?: boolean;
}
export class StepProgress {
  @IsString() @MaxLength(100) id!: string;
  @IsInt() @Min(1) bookId!: number;
  @IsString() @MaxLength(4096) resume!: string;
  @IsBoolean() done!: boolean;
}
