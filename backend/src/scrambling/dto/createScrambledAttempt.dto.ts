import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Min,
} from 'class-validator';
import { roundIdRegex } from 'src/constants';

export class CreateScrambledAttemptDto {
  @IsString()
  @IsNotEmpty()
  personId: string;

  @IsString()
  @IsNotEmpty()
  scramblerId: string;

  @IsString()
  @Matches(roundIdRegex)
  @IsNotEmpty()
  roundId: string;

  @IsInt()
  @Min(1)
  attemptNumber: number;

  @IsBoolean()
  isExtra: boolean;
}
