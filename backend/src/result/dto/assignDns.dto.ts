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

import { DoubleCheckAttemptDto } from './doubleCheck.dto';

export class AssignDnsDto {
  /** Also double-check the result, from double check's ID flow (SPEC-020) */
  @IsOptional()
  @IsBoolean()
  doubleCheck?: boolean;

  /** With doubleCheck: the attempts as the delegate checked them */
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => DoubleCheckAttemptDto)
  attempts?: DoubleCheckAttemptDto[];
}

export class AssignDnsInRoundDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  resultIds: string[];
}
