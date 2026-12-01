import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

import { SendingResultsFrequency } from '../../generated/prisma/client';

export class UpdateCompetitionDto {
  /**
   * Empty when results don't go to WCA Live (Integrated Live Results, or
   * none yet): the form hides the field then, so it can't be filled
   */
  @IsString()
  scoretakingToken: string;

  @IsEnum(SendingResultsFrequency)
  sendingResultsFrequency: SendingResultsFrequency;

  @IsString()
  @IsOptional()
  cubingContestsToken: string;

  @IsBoolean()
  shouldChangeGroupsAutomatically: boolean;

  @IsBoolean()
  useFkmTimeDevices: boolean;

  /** Open later rounds in WCA Integrated Live Results without asking */
  @IsBoolean()
  @IsOptional()
  openRoundsAutomatically?: boolean;
}
