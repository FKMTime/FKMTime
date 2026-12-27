import { Competition as Wcif } from 'wcif-helpers';

/**
 * The registrants who compete in a round: everyone registered for the event
 * in its first round, and those assigned to its groups in later ones
 */
export const getEligibleRegistrantIds = (
  roundId: string,
  wcif: Wcif,
): number[] => {
  const [eventId, roundNumber] = roundId.split('-r');
  const groupIds = new Set(
    wcif.schedule.venues
      .flatMap((venue) => venue.rooms)
      .flatMap((room) => room.activities)
      .filter((activity) => activity.activityCode === roundId)
      .flatMap((activity) => activity.childActivities)
      .map((group) => group.id),
  );
  return wcif.persons
    .filter((person) =>
      parseInt(roundNumber) === 1
        ? (person.registration?.eventIds as string[] | undefined)?.includes(
            eventId,
          )
        : person.assignments?.some(
            (assignment) =>
              assignment.assignmentCode === 'competitor' &&
              groupIds.has(assignment.activityId),
          ),
    )
    .flatMap((person) => (person.registrantId ? [person.registrantId] : []));
};
