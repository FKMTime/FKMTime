import {
    EventId,
    getEventName as getWcaEventName,
    parseActivityCode,
} from "@wca/helpers";
import { Activity, Competition, Room as WCIFRoom } from "wcif-helpers";

import { getEventName, getEventShortName, isUnofficialEvent } from "./events";

export const getEventIdFromRoundId = (roundId: string) => {
    return roundId.split("-")[0];
};

export const prettyActivityName = (activity: string) => {
    switch (activity) {
        case "COMPETITOR":
            return "Competitor";
        case "JUDGE":
            return "Judge";
        case "RUNNER":
            return "Runner";
        case "SCRAMBLER":
            return "Scrambler";
        case "DELEGATE":
            return "Delegate";
        default:
            return "Unknown activity";
    }
};

export const getGroupsByRoundId = (roundId: string, wcif: Competition) => {
    let activitiesToReturn: Activity[] = [];
    wcif.schedule.venues[0].rooms.forEach((room: WCIFRoom) => {
        room.activities.forEach((activity: Activity) => {
            if (activity.activityCode === roundId) {
                activitiesToReturn = activitiesToReturn.concat(
                    activity.childActivities
                );
            }
        });
    });
    const eventId = getEventIdFromRoundId(roundId);
    if (isUnofficialEvent(eventId)) {
        activitiesToReturn.push({
            id: 1,
            activityCode: `${roundId}-g1`,
            name: `${getEventName(eventId)}, Round 1, Group 1`,
            startTime: "",
            endTime: "",
            childActivities: [],
            scrambleSetId: null,
            extensions: [],
        });
    }
    return activitiesToReturn.sort((a, b) =>
        a.activityCode.localeCompare(b.activityCode)
    );
};

/**
 * The group a redo for this competitor belongs to: their own group in the
 * round, else the round's last group (SPEC-007)
 */
export const getRedoGroupId = (
    roundId: string,
    registrantId: number | undefined,
    wcif: Competition
): string => {
    const groups = getGroupsByRoundId(roundId, wcif);
    const person = wcif.persons.find((p) => p.registrantId === registrantId);
    const ownGroup = person?.assignments
        ?.filter((a) => a.assignmentCode === "competitor")
        .map((a) => groups.find((group) => group.id === a.activityId))
        .find((group) => group !== undefined);
    const groupNumber = (code: string) => Number(code.split("-g")[1]);
    const lastGroup = groups
        .map((group) => group.activityCode)
        .sort((a, b) => groupNumber(a) - groupNumber(b))
        .at(-1);
    return ownGroup?.activityCode ?? lastGroup ?? `${roundId}-g1`;
};

export const getActivityName = (activity: Activity) => {
    return activity.activityCode.startsWith("other")
        ? activity.name
        : activityCodeToName(activity.activityCode);
};

/**
 * The WCA's name for an official event. @wca/helpers throws for official
 * events newer than its own list (FTO), so those take FKMTime's name.
 */
const officialEventName = (eventId: string) => {
    try {
        return getWcaEventName(eventId as EventId);
    } catch {
        return getEventName(eventId) || eventId;
    }
};

/** What an activity code looks like, e.g. "333-r1-g2" or "333mbf-r1-a1" */
const ACTIVITY_CODE = /^[a-z0-9]+(-r\d+)?(-g\d+)?(-a\d+)?$/;

const officialActivityCodeToName = (activityCode: string) => {
    // From a mistyped address: parseActivityCode throws for it, and a name
    // isn't worth losing the whole page over
    if (!ACTIVITY_CODE.test(activityCode)) return activityCode;
    const { eventId, roundNumber, groupNumber, attemptNumber } =
        parseActivityCode(activityCode);
    return [
        officialEventName(eventId),
        roundNumber && `Round ${roundNumber}`,
        groupNumber && `Group ${groupNumber}`,
        attemptNumber && `Attempt ${attemptNumber}`,
    ]
        .filter(Boolean)
        .join(", ");
};

export const activityCodeToName = (
    activityCode: string,
    shortEvent?: boolean,
    shortRound?: boolean,
    shortGroup?: boolean
): string => {
    if (!activityCode) return "";

    const [eventId, roundAndGroup] = activityCode.split("-r");
    const eventName = getEventName(eventId);

    let finalName = isUnofficialEvent(eventId)
        ? `${eventName}, Round ${roundAndGroup?.split("-g")[0]}`
        : officialActivityCodeToName(activityCode);

    if (shortEvent) {
        finalName = finalName.replace(
            eventName || "",
            getEventShortName(eventId) || ""
        );
    }
    if (shortRound) {
        finalName = finalName.replace("Round ", "R");
    }

    if (shortGroup) {
        finalName = finalName.replace("Group ", "G");
    }

    return finalName;
};
