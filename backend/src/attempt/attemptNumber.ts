import { HttpException } from '@nestjs/common';
import { activityName } from 'src/activityName';
import { getMaxAttempts } from 'src/wcif-helpers';
import { Competition, getRoundInfoFromWcif } from 'wcif-helpers';

import { AttemptType } from '../generated/prisma/client';

/**
 * Every standard attempt counts towards the result, so one numbered past the
 * round's format would count as well. Extras can go past it.
 */
export const assertNumberInFormat = (
  attempt: { attemptNumber: number; type: AttemptType },
  roundId: string,
  wcif: Competition,
) => {
  if (attempt.type !== AttemptType.STANDARD_ATTEMPT) return;
  const max = getMaxAttempts(getRoundInfoFromWcif(roundId, wcif)?.format ?? '');
  if (attempt.attemptNumber > max) {
    throw new HttpException(
      `${activityName(roundId)} goes up to attempt ${max}`,
      400,
    );
  }
};
