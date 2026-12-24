import { ConflictException } from '@nestjs/common';

import { DbService } from '../db/db.service';

/**
 * What an instance holds belongs to the competition it was set up for, so
 * nothing is added before one is imported. `what` is a plural: "screens".
 */
export async function requireImportedCompetition(
  prisma: DbService,
  what: string,
) {
  const competition = await prisma.competition.findFirst({
    select: { id: true },
  });
  if (!competition) {
    throw new ConflictException(`Import the competition before adding ${what}`);
  }
}
