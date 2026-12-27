import { WcaCareer } from '../generated/prisma/client';
import { PersonalBest } from './personalBest';

export interface Career {
  competitions: number;
  podiums: number;
  records: { national: number; continental: number; world: number };
}

/** One person in GET /result/public/round/:roundId/personal-bests */
export interface RoundPersonalBest {
  person: {
    id: string;
    name: string;
    wcaId: string | null;
    registrantId: number | null;
    countryIso2: string | null;
    canCompete: boolean;
  };
  /** Before this round */
  personalBest: PersonalBest;
  /** Before this competition; null when it isn't known */
  career: Career | null;
}

/**
 * Someone registered with the WCA who has no WCA ID is at their first
 * competition, so their counts are known to be zero. Without a WCA account,
 * as for people created on site, or a fetched career they are unknown.
 */
export const careerOf = (
  wcaId: string | null,
  wcaUserId: number | null,
  stored: WcaCareer | null,
): Career | null => {
  if (stored) {
    return {
      competitions: stored.competitions,
      podiums: stored.podiums,
      records: {
        national: stored.nationalRecords,
        continental: stored.continentalRecords,
        world: stored.worldRecords,
      },
    };
  }
  if (wcaId !== null || wcaUserId === null) return null;
  return {
    competitions: 0,
    podiums: 0,
    records: { national: 0, continental: 0, world: 0 },
  };
};
