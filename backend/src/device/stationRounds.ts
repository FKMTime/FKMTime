import { Activity, Competition as WCIF } from 'wcif-helpers';

/** "333-r1-g2" → "333-r1" */
export const groupIdToRoundId = (groupId: string) => groupId.split('-g')[0];

export interface StationForRounds {
  customGroupId: string | null;
  room: { currentGroupIds: string[] };
}

/**
 * The groups a station takes attempts for: its own group when a delegate
 * pointed it at one (SPEC-007), otherwise the groups running in its room.
 * A pointed station behaves exactly as if its room were running that group.
 */
export const getStationGroupIds = (device: StationForRounds): string[] =>
  device.customGroupId ? [device.customGroupId] : device.room.currentGroupIds;

/** The rounds of the groups a station takes attempts for */
export const getStationRoundIds = (device: StationForRounds): string[] => [
  ...new Set(getStationGroupIds(device).map(groupIdToRoundId)),
];

const byStartTime = (a: Activity, b: Activity) =>
  new Date(a.startTime).getTime() - new Date(b.startTime).getTime();

/** The round's last group in the schedule, across every room */
export const getLastGroupOfRound = (roundId: string, wcif: WCIF): string => {
  const groups = wcif.schedule.venues
    .flatMap((venue) => venue.rooms)
    .flatMap((room) => room.activities)
    .filter((activity) => activity.activityCode === roundId)
    .flatMap((round) => round.childActivities ?? [])
    .sort(byStartTime);
  return groups[groups.length - 1]?.activityCode ?? `${roundId}-g1`;
};
