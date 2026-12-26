import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsString,
  MaxLength,
} from 'class-validator';

export class PageTipsDto {
  @IsBoolean()
  enabled: boolean;

  /** Pages whose tip was already shown */
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  seen: string[];
}
