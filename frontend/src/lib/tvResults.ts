import { Competition as WCIF } from "wcif-helpers";

import { DNF_VALUE, DNS_VALUE } from "./constants";
import { Attempt } from "./interfaces";
import { attemptValue, RankedResult } from "./ranking";

/** Rows of the ranking that fit on the 1280×720 stage (SPEC-022) */
export const TV_RESULTS_PER_PAGE = 13;

/** How long a new attempt's cell stays lit */
export const TV_ENTERED_MS = 4_000;

/** How many pages a ranking of `count` rows takes on the slide */
export const tvResultPages = (count: number, topOnly: boolean) =>
    topOnly ? 1 : Math.max(1, Math.ceil(count / TV_RESULTS_PER_PAGE));

/** An attempt as WCA Live encodes it: +2 added, -1 for DNF, -2 for DNS */
export const wcaEncoded = (attempt: Attempt) =>
    attempt.penalty === DNS_VALUE
        ? DNS_VALUE
        : attempt.penalty === DNF_VALUE
          ? DNF_VALUE
          : attemptValue(attempt);

/** Regulation 9p1: at least a quarter of the competitors are eliminated */
const MAX_ADVANCING_SHARE = 0.75;

/** A final's podium */
const PODIUM = 3;

/**
 * Whether a ranked row is within the advancement cut, from the next
 * round's participation ruleset in the WCIF. A final marks its top 3.
 * Rounds whose cut is shared with linked rounds get no marks: this round's
 * ranking alone can't tell who is through.
 */
export const createAdvancingCheck = (
    wcif: WCIF | undefined,
    roundId: string,
    ranked: RankedResult[],
    format: string
): ((row: RankedResult) => boolean) => {
    const none = () => false;
    const eventId = roundId.split("-r")[0];
    const event = wcif?.events.find((e) => e.id === eventId);
    if (!event) return none;
    const roundNumber = Number(roundId.split("-r")[1]);
    const laterRounds = event.rounds.filter(
        (round) => Number(round.id.split("-r")[1]) > roundNumber
    );
    if (laterRounds.length === 0) {
        return (row) => row.position !== null && row.position <= PODIUM;
    }

    const source = laterRounds
        .map((round) => round.participationRuleset?.participationSource)
        .find((s) => s?.type === "round" && s.roundId === roundId);
    if (!source || source.type !== "round") return none;

    const competed = ranked.filter((row) => row.position !== null).length;
    const maxAdvancing = Math.floor(competed * MAX_ADVANCING_SHARE);
    const condition = source.resultCondition;
    const byPosition = (cut: number) => (row: RankedResult) =>
        row.position !== null && row.position <= Math.min(cut, maxAdvancing);

    switch (condition.type) {
        case "ranking":
            return byPosition(condition.value);
        case "percent":
            return byPosition(Math.floor((competed * condition.value) / 100));
        case "resultAchieved": {
            const limit = condition.value;
            if (limit === null) return none;
            const scoreOf = (row: RankedResult) => {
                if (condition.scope === "average" && format !== "1") {
                    return row.average !== null && row.average > 0
                        ? row.average
                        : Infinity;
                }
                return Math.min(Infinity, ...row.submitted.map(attemptValue));
            };
            return (row) =>
                row.position !== null &&
                row.position <= maxAdvancing &&
                scoreOf(row) < limit;
        }
    }
};
