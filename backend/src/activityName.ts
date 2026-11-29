import { activityCodeToName } from '@wca/helpers';

import { eventsData } from './events';

/**
 * What people read for a round or group: "333-r2-g1" → "3x3x3 Cube, Round 2,
 * Group 1". Never show the code itself.
 *
 * @wca/helpers throws for events it doesn't know (FTO, FKMTime's unofficial
 * events), so those take FKMTime's own event name.
 */
export const activityName = (activityCode: string): string => {
  try {
    return activityCodeToName(activityCode);
  } catch {
    const match = activityCode.match(
      /^(\w+)(?:-r(\d+))?(?:-g(\d+))?(?:-a(\d+))?$/,
    );
    if (!match) return activityCode;
    const [, eventId, round, group, attempt] = match;
    return [
      eventsData.find((event) => event.id === eventId)?.name ?? eventId,
      round && `Round ${round}`,
      group && `Group ${group}`,
      attempt && `Attempt ${attempt}`,
    ]
      .filter(Boolean)
      .join(', ');
  }
};
