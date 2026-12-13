import {
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateSceneDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  /** { [screenId]: Program }; a screen left out gets `otherScreens` */
  @IsOptional()
  @IsObject()
  programs?: Record<string, unknown>;

  /** What every other screen shows; null keeps them as they are */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsObject()
  otherScreens?: Record<string, unknown> | null;

  /** The WCIF schedule activity whose start asks to apply the scene */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  activityId?: number | null;
}

export class CreateSceneDto extends UpdateSceneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  declare name: string;
}

export class SaveCurrentSceneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name: string;
}
