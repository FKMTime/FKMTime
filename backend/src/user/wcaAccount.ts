import { HttpException } from '@nestjs/common';

/** Refuses a username or password for an account that signs in with the WCA */
export const assertNotWcaAccount = (user: { wcaUserId: number | null }) => {
  if (user.wcaUserId !== null) {
    throw new HttpException(
      'This account signs in with the WCA, so it has no username or password',
      400,
    );
  }
};
