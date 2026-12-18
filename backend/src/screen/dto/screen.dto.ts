import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export const SCREEN_THEMES = ['light', 'dark'] as const;
export const SCREEN_COMMANDS = [
  'identify',
  'hideName',
  'reload',
  'testSound',
] as const;
export type ScreenCommand = (typeof SCREEN_COMMANDS)[number];

export class UpdateScreenDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  /** Null: all rooms */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  roomId?: string | null;

  @IsOptional()
  @IsObject()
  program?: Record<string, unknown>;

  @IsOptional()
  @IsIn(SCREEN_THEMES)
  theme?: string;

  @IsOptional()
  @IsBoolean()
  soundEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  volume?: number;

  @IsOptional()
  @IsBoolean()
  announcements?: boolean;
}

export class AddScreenDto extends UpdateScreenDto {
  /** The code the screen shows */
  @IsString()
  @IsNotEmpty()
  code: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  declare name: string;
}

export class ScreenCommandDto {
  @IsIn(SCREEN_COMMANDS)
  kind: ScreenCommand;
}
