import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

import { StaffRole } from '../../generated/prisma/client';

export class AddNotAssignedPersonDto {
  @IsString()
  @IsNotEmpty()
  personId: string;

  @IsEnum(StaffRole)
  role: StaffRole;

  /** For a group still ahead: they are expected in it, not present yet */
  @IsBoolean()
  @IsOptional()
  expected?: boolean;
}
