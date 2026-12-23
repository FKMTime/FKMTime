import { IsNotEmpty, IsString } from 'class-validator';

import { Role } from '../../generated/prisma/client';

export class JwtAuthDto {
  @IsNotEmpty()
  @IsString()
  userId: string;

  roles: Role[];

  /** User.tokenVersion when the token was issued; absent on older tokens */
  tokenVersion?: number;

  /** Expiry of the token, in seconds since epoch (set when validated) */
  exp?: number;

  /** Id of the token (set when validated); absent on older tokens */
  sessionId?: string;
}
