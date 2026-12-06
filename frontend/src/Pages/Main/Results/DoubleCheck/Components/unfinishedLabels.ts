import { UnfinishedReason, UnfinishedScorecard } from "@/lib/interfaces";
import { resultToString } from "@/lib/resultFormatters";
import { getSubmittedAttempts } from "@/lib/utils";

/** Only these can have their remaining attempts filled with DNS */
export const isFillable = (reason: UnfinishedReason) =>
    reason === "missing" || reason === "groupRunning";

export const REASON_LABELS: Record<UnfinishedReason, string> = {
    missing: "Not done",
    groupRunning: "Group still solving",
    extraWaiting: "Extra waiting",
    unresolved: "Open incident",
};

/** "Attempt 2 → DNS", "Attempts 2 and 3 → DNS", "Attempts 2, 3 and 4 → DNS" */
export const attemptsToDnsLabel = (numbers: number[]) => {
    if (numbers.length === 1) return `Attempt ${numbers[0]} → DNS`;
    const head = numbers.slice(0, -1).join(", ");
    return `Attempts ${head} and ${numbers[numbers.length - 1]} → DNS`;
};

/** "1 attempt · 0:47.60 left" */
export const progressLabel = (entry: UnfinishedScorecard) => {
    const done = getSubmittedAttempts(entry.attempts).length;
    const remaining = entry.cumulativeLimit?.remaining;
    return [
        `${done} ${done === 1 ? "attempt" : "attempts"}`,
        remaining != null && `${resultToString(remaining)} left`,
    ]
        .filter(Boolean)
        .join(" · ");
};
