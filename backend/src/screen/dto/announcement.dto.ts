import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/** The longest a timed announcement can stay up: a day */
export const MAX_ANNOUNCEMENT_SECONDS = 24 * 60 * 60;

export class CreateAnnouncementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  subtitle?: string | null;

  /** Null: every room */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  roomId?: string | null;

  /** Empty: every screen that matches the room */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  screenIds?: string[];

  @IsOptional()
  @IsBoolean()
  chime?: boolean;

  /** Null: until someone clears it */
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(5)
  @Max(MAX_ANNOUNCEMENT_SECONDS)
  seconds: number | null;
}

export class AnnouncementPresetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  subtitle?: string | null;
}

export class CallNextGroupDto {
  @IsString()
  @IsNotEmpty()
  roomId: string;
}

export class AnnouncementSettingsDto {
  @IsInt()
  @Min(5)
  @Max(120)
  announcementSeconds: number;

  @IsBoolean()
  announceNextGroup: boolean;

  /** Empty or null: the default sentence */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  waitingAreaText?: string | null;
}
