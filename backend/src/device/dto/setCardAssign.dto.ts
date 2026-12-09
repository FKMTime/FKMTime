import { IsOptional, IsString } from 'class-validator';

/** The person a station in card mode asks for; null asks for nobody yet */
export class SetCardAssignDto {
  @IsString()
  @IsOptional()
  personId: string | null;
}
