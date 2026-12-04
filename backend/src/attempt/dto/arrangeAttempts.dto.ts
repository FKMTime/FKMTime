import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

class ArrangedAttemptDto {
  /** The standard attempt, then the extras that redid it in turn */
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  chain: string[];

  /** The chain's last attempt still waits for an extra */
  @IsOptional()
  @IsBoolean()
  waitsForExtra?: boolean;
}

export class ArrangeAttemptsDto {
  @IsString()
  @IsNotEmpty()
  resultId: string;

  /** One per attempt of the round, in order */
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ArrangedAttemptDto)
  attempts: ArrangedAttemptDto[];

  /** Extras that count for no attempt */
  @IsArray()
  @IsString({ each: true })
  notCounted: string[];
}
