import { average } from "./average";
import { DNF_VALUE } from "./constants";
import { Attempt } from "./interfaces";

/** What the live solving board says is still possible (SPEC-017) */
export type Forecast =
    | { kind: "none" }
    /** After 3 of an Ao5: the mean of the solves so far */
    | { kind: "projected"; value: number }
    /** After 4 of an Ao5: the best and worst average still possible */
    | { kind: "range"; best: number; worst: number }
    | { kind: "final"; value: number };

// average() reads attempts as entered: a time and a penalty. The live
// packet sends WCA-encoded results (+2 already added, -1 DNF, -2 DNS).
const asAttempt = (result: number) =>
    ({
        value: result < 0 ? 0 : result,
        penalty: result < 0 ? result : 0,
    }) as Attempt;

const isSolved = (result: number) => result > 0;

/** The fastest possible 5th solve: it drops out as the best */
const BEST_POSSIBLE = 1;

/**
 * The forecast for a round format and the counted attempts so far, WCA
 * encoded. Ao5: projected after 3, best/worst possible after 4, the average
 * after 5. Mo3: the mean after 3. Best-of rounds have no forecast.
 */
export const getForecast = (format: string, attempts: number[]): Forecast => {
    const counted = attempts.map(asAttempt);
    if (format === "m") {
        return attempts.length === 3
            ? { kind: "final", value: average(counted) ?? DNF_VALUE }
            : { kind: "none" };
    }
    if (format !== "a") return { kind: "none" };
    if (attempts.length >= 5) {
        return {
            kind: "final",
            value: average(counted.slice(0, 5)) ?? DNF_VALUE,
        };
    }
    if (attempts.length === 4) {
        return {
            kind: "range",
            best: average([...counted, asAttempt(BEST_POSSIBLE)]) ?? DNF_VALUE,
            worst: average([...counted, asAttempt(DNF_VALUE)]) ?? DNF_VALUE,
        };
    }
    if (attempts.length === 3) {
        const solved = attempts.filter(isSolved);
        // One DNF drops out as the worst; a second makes the average DNF
        if (solved.length < 2) return { kind: "projected", value: DNF_VALUE };
        const mean =
            solved.reduce((sum, result) => sum + result, 0) / solved.length;
        return { kind: "projected", value: Math.round(mean) };
    }
    return { kind: "none" };
};
