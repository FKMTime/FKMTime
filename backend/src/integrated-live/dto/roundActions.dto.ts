import { IsArray, IsInt, IsString } from 'class-validator';

export class QuitCompetitorsDto {
  /** The IDs on the competitors' scorecards */
  @IsArray()
  @IsInt({ each: true })
  registrantIds: number[];
}

export class WithdrawDto {
  /** Exactly the WCA's next in line, or empty for nobody */
  @IsArray()
  @IsInt({ each: true })
  advancingIds: number[];
}

export class PlaceInGroupDto {
  @IsString()
  personId: string;

  @IsString()
  groupId: string;
}
