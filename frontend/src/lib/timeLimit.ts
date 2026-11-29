import { TimeLimit } from "wcif-helpers";

import { DNF_VALUE, DNS_VALUE } from "./constants";

/**
 * Whether an attempt goes over the round's time limit, so it has to be saved
 * as a DNF. Penalties count towards the limit (+2 is 200 centiseconds).
 * Checks the per-attempt limit only; a cumulative limit isn't applied here.
 */
export const isOverTimeLimit = (
    value: number,
    penalty: number,
    timeLimit: TimeLimit | null | undefined
) =>
    !!timeLimit &&
    penalty !== DNF_VALUE &&
    penalty !== DNS_VALUE &&
    value + penalty * 100 > timeLimit.centiseconds;
