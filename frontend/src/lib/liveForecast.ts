import { average, roundOver10Mins } from "./average";
import { DNF_VALUE } from "./constants";
import { Attempt } from "./interfaces";

/** What the live solving board says is still possible (SPEC-017) */
export type Forecast =
    | { kind: "none" }
    /** After 3 of an Ao5 or 2 of a Mo3: the average so far */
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

/** The average of a complete round, from WCA-encoded results */
export const averageOfResults = (results: number[]) =>
    average(results.map(asAttempt)) ?? DNF_VALUE;

/**
 * The average so far, as WCA Live projects it: the solves an average of 5
 * would keep if it ended now. That is the mean of the first 1 or 2 solves,
 * the median of 3 and the mean of the middle two of 4. A mean of 3 keeps
 * every solve. DNF when a DNF is kept, null before the first solve.
 */
export const projectedAverage = (format: string, results: number[]) => {
    if (results.length === 0) return null;
    if (results.length >= solveSlots(format)) {
        return averageOfResults(results.slice(0, solveSlots(format)));
    }
    const sorted = results
        .slice()
        .sort(
            (a, b) =>
                (isSolved(a) ? a : Infinity) - (isSolved(b) ? b : Infinity) || 0
        );
    const kept =
        format === "a" && sorted.length >= 3 ? sorted.slice(1, -1) : sorted;
    if (!kept.every(isSolved)) return DNF_VALUE;
    const sum = kept.reduce((total, result) => total + result, 0);
    return roundOver10Mins(Math.round(sum / kept.length));
};

/** The fastest possible 5th solve: it drops out as the best */
const BEST_POSSIBLE = 1;

/**
 * The forecast for a round format and the counted attempts so far, WCA
 * encoded. Ao5: projected after 3, best/worst possible after 4, the average
 * after 5. Mo3: projected after 2, the mean after 3. Best-of rounds have no
 * forecast.
 */
export const getForecast = (format: string, attempts: number[]): Forecast => {
    const counted = attempts.map(asAttempt);
    if (format === "m") {
        if (attempts.length >= 3) {
            return {
                kind: "final",
                value: average(counted.slice(0, 3)) ?? DNF_VALUE,
            };
        }
        if (attempts.length === 2) {
            return {
                kind: "projected",
                value: projectedAverage(format, attempts) ?? DNF_VALUE,
            };
        }
        return { kind: "none" };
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
        return {
            kind: "projected",
            value: projectedAverage(format, attempts) ?? DNF_VALUE,
        };
    }
    return { kind: "none" };
};

/** How many solves a round format has: 5 for Ao5, 3 for Mo3, n for Bo n */
export const solveSlots = (format: string) =>
    format === "a" ? 5 : format === "m" ? 3 : Number(format) || 5;

/**
 * The solves an Ao5 drops once all five are in, shown in brackets: the best
 * and the worst (a DNF counts as the worst). None for other formats.
 */
export const droppedSolves = (format: string, attempts: number[]) => {
    if (format !== "a" || attempts.length !== 5) return [];
    const rank = (result: number) => (result > 0 ? result : Infinity);
    const indexed = attempts.map((result, index) => ({ result, index }));
    const best = indexed.reduce((a, b) =>
        rank(b.result) < rank(a.result) ? b : a
    );
    const worst = indexed.reduce((a, b) =>
        rank(b.result) >= rank(a.result) ? b : a
    );
    return [best.index, worst.index];
};
