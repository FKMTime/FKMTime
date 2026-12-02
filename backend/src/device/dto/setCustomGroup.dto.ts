import {
  ArrayNotEmpty,
  IsArray,
  IsString,
  Matches,
  ValidateIf,
} from 'class-validator';
import { groupIdRegex } from 'src/constants';

export class SetCustomGroupDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  deviceIds: string[];

  /** The group to point the stations at, or null to send them back to their room */
  @ValidateIf((dto: SetCustomGroupDto) => dto.groupId !== null)
  @IsString()
  @Matches(groupIdRegex)
  groupId: string | null;
}
