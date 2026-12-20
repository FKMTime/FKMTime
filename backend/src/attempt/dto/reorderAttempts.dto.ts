import { ArrayMaxSize, IsArray, IsString } from 'class-validator';

/** Far more attempts than any result has, extras included */
export const MAX_REORDERED_ATTEMPTS = 100;

export class ReorderAttemptsDto {
  @IsArray()
  @ArrayMaxSize(MAX_REORDERED_ATTEMPTS)
  @IsString({ each: true })
  attemptIds: string[];

  @IsString()
  resultId: string;
}
