// What a commentator needs to know during a final: who can still win or reach
// the podium, the time a last solve has to be, and what each result changed.
import { DNF_VALUE } from "./constants";
import { averageOfResults, projectedAverage, solveSlots } from "./liveForecast";
import { RecordTag, StandingRecord } from "./liveRecords";

export interface Finalist {
    id: string;
    name: string;
    /** Counted results in order, as WCA encodes them: -1 DNF, -2 DNS */
    results: number[];
    /** Their best before this round; null where they have none */
    personalBest: { single: number | null; average: number | null };
}

export interface FinalRound {
    /** The WCIF round format: "a", "m", "1", "2", "3", "5" */
    format: string;
    cutoff: { numberOfAttempts: number; resultValue: number } | null;
    /**
     * Everyone who can still get a result, those who haven't started
     * included: without them nobody could be called sure of a place.
     */
    finalists: Finalist[];
}

/** The fastest solve that can still be made */
const FASTEST = 1;
/** An hour: slower than any solve */
const SLOWEST = 360_000;

/** What ranks a result, lower first: average then single, or only the single */
type RankKey = number[];

const compareKeys = (a: RankKey, b: RankKey) => {
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
};

const rankValue = (result: number | null) =>
    result !== null && result > 0 ? result : Infinity;

export const hasAverage = (format: string) => format === "a" || format === "m";

const bestSingle = (results: number[]) =>
    Math.min(Infinity, ...results.map(rankValue));

/** Someone who missed the cutoff gets no more solves and no average */
const missedCutoff = (round: FinalRound, results: number[]) => {
    const { cutoff } = round;
    return (
        cutoff !== null &&
        results.length >= cutoff.numberOfAttempts &&
        bestSingle(results.slice(0, cutoff.numberOfAttempts)) >=
            cutoff.resultValue
    );
};

const isDone = (round: FinalRound, results: number[]) =>
    results.length >= solveSlots(round.format) || missedCutoff(round, results);

const keyWith = (
    round: FinalRound,
    results: number[],
    averageOf: (results: number[]) => number | null
): RankKey => {
    if (!hasAverage(round.format)) return [bestSingle(results)];
    const average = missedCutoff(round, results) ? null : averageOf(results);
    return [rankValue(average), bestSingle(results)];
};

/** The result as it stands, with the average so far */
const currentKey = (round: FinalRound, results: number[]) =>
    keyWith(round, results, (r) => projectedAverage(round.format, r));

/** The result if every solve left were `result` */
const keyIfRestAre = (round: FinalRound, results: number[], rest: number) => {
    if (missedCutoff(round, results)) return currentKey(round, results);
    const missing = solveSlots(round.format) - results.length;
    return keyWith(
        round,
        [...results, ...Array<number>(Math.max(0, missing)).fill(rest)],
        averageOfResults
    );
};
const bestPossible = (round: FinalRound, results: number[]) =>
    keyIfRestAre(round, results, FASTEST);
const worstPossible = (round: FinalRound, results: number[]) =>
    keyIfRestAre(round, results, DNF_VALUE);

/** A place takes at least one finished solve */
const hasSuccess = (key: RankKey) => key[key.length - 1] !== Infinity;

/** Whether a place is certain, still possible or gone */
export type Chance = "sure" | "open" | "out";

/**
 * Whether someone finishes in the first `places`, whatever happens. A shared
 * place counts as that place. Solves don't depend on each other, so the best
 * and worst cases can all happen together, which makes both ends exact.
 */
const chanceOf = (
    mine: { best: RankKey; worst: RankKey },
    others: { best: RankKey; worst: RankKey }[],
    places: number
): Chance => {
    const surelyAhead = others.filter(
        (other) => compareKeys(other.worst, mine.best) < 0
    ).length;
    if (!hasSuccess(mine.best) || surelyAhead >= places) return "out";
    const possiblyAhead = others.filter(
        (other) => compareKeys(other.best, mine.worst) < 0
    ).length;
    return hasSuccess(mine.worst) && possiblyAhead < places ? "sure" : "open";
};

export interface Standing {
    finalist: Finalist;
    /** Shared by ties; null before the first solve */
    place: number | null;
    /** The place after each solve that everyone has made */
    placesBySolve: (number | null)[];
    /** The average, or the average so far; null for none */
    average: number | null;
    /** The best and worst average still possible, before the last solve */
    range: { best: number; worst: number } | null;
    /** The best result so far; DNF_VALUE with only DNFs, null for none */
    single: number | null;
    isDone: boolean;
    win: Chance;
    /** Null with fewer than 3 finalists, who have no podium to race for */
    podium: Chance | null;
}

const PODIUM = 3;

const placesFrom = (
    round: FinalRound,
    resultsOf: (f: Finalist) => number[]
) => {
    const keys = round.finalists.map((f) => currentKey(round, resultsOf(f)));
    return round.finalists.map((finalist, index) =>
        resultsOf(finalist).length === 0
            ? null
            : 1 +
              keys.filter(
                  (key, other) =>
                      resultsOf(round.finalists[other]).length > 0 &&
                      compareKeys(key, keys[index]) < 0
              ).length
    );
};

const asResult = (value: number) => (value === Infinity ? DNF_VALUE : value);

/** Everyone in the round, ranked by their results so far */
export const getStandings = (round: FinalRound): Standing[] => {
    const { format, finalists } = round;
    const places = placesFrom(round, (f) => f.results);
    const extremes = finalists.map(({ results }) => ({
        best: bestPossible(round, results),
        worst: worstPossible(round, results),
    }));
    // Someone who missed the cutoff makes no more solves to wait for
    const solving = finalists.filter((f) => !missedCutoff(round, f.results));
    const solvedByAll = Math.min(
        ...(solving.length > 0 ? solving : finalists).map(
            (f) => f.results.length
        )
    );
    const history = Array.from(
        { length: finalists.length > 0 ? solvedByAll : 0 },
        (_, solve) => placesFrom(round, (f) => f.results.slice(0, solve + 1))
    );

    return finalists
        .map((finalist, index): Standing => {
            const { results } = finalist;
            const done = isDone(round, results);
            const others = extremes.filter((_, other) => other !== index);
            const chance = (count: number) =>
                chanceOf(extremes[index], others, count);
            return {
                finalist,
                place: places[index],
                placesBySolve: history.map((after) => after[index]),
                average:
                    hasAverage(format) && !missedCutoff(round, results)
                        ? projectedAverage(format, results)
                        : null,
                range:
                    hasAverage(format) &&
                    !done &&
                    results.length === solveSlots(format) - 1
                        ? {
                              best: asResult(extremes[index].best[0]),
                              worst: asResult(extremes[index].worst[0]),
                          }
                        : null,
                single:
                    results.length > 0 ? asResult(bestSingle(results)) : null,
                isDone: done,
                win: chance(1),
                podium: finalists.length >= PODIUM ? chance(PODIUM) : null,
            };
        })
        .sort(
            (a, b) =>
                (a.place ?? Infinity) - (b.place ?? Infinity) ||
                a.finalist.name.localeCompare(b.finalist.name)
        );
};

/** What the next solve has to be */
export type Need =
    /** Nothing: even a DNF is enough */
    | { kind: "sure" }
    /** Any time, only not a DNF */
    | { kind: "finish" }
    /** This time or faster, in centiseconds */
    | { kind: "time"; value: number }
    /** No time is fast enough */
    | { kind: "none" };

/**
 * The slowest solve that `isEnough`, found by halving. A solve faster than
 * one that is enough has to be enough too.
 */
const slowestEnough = (isEnough: (solve: number) => boolean): Need => {
    if (isEnough(DNF_VALUE)) return { kind: "sure" };
    if (!isEnough(FASTEST)) return { kind: "none" };
    if (isEnough(SLOWEST)) return { kind: "finish" };
    let enough = FASTEST;
    let tooSlow = SLOWEST;
    while (tooSlow - enough > 1) {
        const middle = Math.floor((enough + tooSlow) / 2);
        if (isEnough(middle)) enough = middle;
        else tooSlow = middle;
    }
    return { kind: "time", value: enough };
};

const isSameNeed = (a: Need, b: Need) =>
    a.kind === b.kind &&
    (a.kind !== "time" || b.kind !== "time" || a.value === b.value);

export interface PlaceTarget {
    chance: Chance;
    /** On the last solve: enough if the others stay on their average so far */
    need: Need | null;
    /** On the last solve: enough whatever the others do */
    certain: Need | null;
    /** Someone still solving can change `need`, shown as "~" */
    isProjected: boolean;
    /** Those still solving whom no solve can pass as things stand */
    blockers: Finalist[];
    /** How many people ahead have to slip before the place is in reach */
    mustSlip: number;
}

/**
 * What a finalist needs to finish in the first `places`; null when the round
 * has fewer people than that. A tie counts against them, so nobody is told a
 * time that only shares the place.
 */
export const getPlaceTarget = (
    round: FinalRound,
    finalistId: string,
    places: number
): PlaceTarget | null => {
    const me = round.finalists.find((f) => f.id === finalistId);
    if (!me || round.finalists.length < places) return null;
    const others = round.finalists.filter((f) => f !== me);
    const myBest = bestPossible(round, me.results);
    const isLastSolve =
        !isDone(round, me.results) &&
        me.results.length === solveSlots(round.format) - 1;

    const against = (
        keyOf: (round: FinalRound, results: number[]) => RankKey
    ): Need | null => {
        if (!isLastSolve) return null;
        const keys = others.map((other) => keyOf(round, other.results));
        return slowestEnough((solve) => {
            const mine = currentKey(round, [...me.results, solve]);
            return (
                hasSuccess(mine) &&
                keys.filter((key) => compareKeys(key, mine) <= 0).length <
                    places
            );
        });
    };
    const need = against(currentKey);
    const certain = against(bestPossible);
    const atLeast = against(worstPossible);
    const ahead = others.filter(
        (other) => compareKeys(currentKey(round, other.results), myBest) <= 0
    );

    return {
        chance: chanceOf(
            { best: myBest, worst: worstPossible(round, me.results) },
            others.map((other) => ({
                best: bestPossible(round, other.results),
                worst: worstPossible(round, other.results),
            })),
            places
        ),
        need,
        certain,
        isProjected:
            need !== null &&
            certain !== null &&
            atLeast !== null &&
            !(isSameNeed(need, certain) && isSameNeed(need, atLeast)),
        blockers: ahead.filter((other) => !isDone(round, other.results)),
        mustSlip: Math.max(0, ahead.length - places + 1),
    };
};

/** Whether a time is faster than the finalist has ever solved */
export const needsPersonalBest = (finalist: Finalist, need: Need) => {
    const { single } = finalist.personalBest;
    return (
        need.kind === "time" &&
        single !== null &&
        need.value < Math.min(single, bestSingle(finalist.results))
    );
};

export interface RecordTarget {
    tag: RecordTag;
    /** What the next solve has to be; null for a record that is unavailable */
    single: Need | null;
    /** Null before the last solve too, when no time would mean anything */
    average: Need | null;
}

/**
 * What the next solve has to be for each record, the highest first and the
 * personal best last. Tying a record sets it; a personal best has to be
 * beaten (SPEC-017). Empty once the finalist has made every solve.
 */
export const getRecordTargets = (
    round: FinalRound,
    finalist: Finalist,
    records: StandingRecord[]
): RecordTarget[] => {
    const { results, personalBest } = finalist;
    if (isDone(round, results)) return [];
    const isLastSolve = results.length === solveSlots(round.format) - 1;

    const target = (
        tag: RecordTag,
        slowestSingle: number | null,
        slowestAverage: number | null
    ): RecordTarget => ({
        tag,
        single:
            slowestSingle === null
                ? null
                : slowestSingle < FASTEST
                  ? { kind: "none" }
                  : { kind: "time", value: slowestSingle },
        average:
            slowestAverage === null || !isLastSolve || !hasAverage(round.format)
                ? null
                : slowestEnough(
                      (solve) =>
                          currentKey(round, [...results, solve])[0] <=
                          slowestAverage
                  ),
    });

    return [
        ...records.map(({ tag, single, average }) =>
            target(tag, single, average)
        ),
        target(
            "PR",
            personalBest.single === null
                ? null
                : Math.min(personalBest.single, bestSingle(results)) - 1,
            personalBest.average === null ? null : personalBest.average - 1
        ),
    ];
};

/** The round as it would be if the finalist's next solve were `result` */
export const withNextResult = (
    round: FinalRound,
    finalistId: string,
    result: number
): FinalRound => ({
    ...round,
    finalists: round.finalists.map((f) =>
        f.id === finalistId ? { ...f, results: [...f.results, result] } : f
    ),
});

/** One counted result, in the order they were entered */
export interface EnteredResult {
    finalistId: string;
    result: number;
}

export interface ResultChange {
    entry: EnteredResult;
    finalist: Finalist;
    /** Which of the finalist's entered results it was, from 1 */
    solve: number;
    from: number | null;
    to: number | null;
    average: number | null;
    /** What the result settled, for anyone in the round */
    settled: {
        sureToWin: Finalist[];
        /** Sure of the podium, without those sure to win */
        surePodium: Finalist[];
        outOfPodium: Finalist[];
        /** Can't win any more but can still reach the podium */
        outOfWin: Finalist[];
    };
}

/**
 * What the latest `count` results changed, newest first. Worked out from the
 * results every time, so a corrected solve changes the lines after it too.
 * `round.finalists` are read for who takes part, not for their results.
 */
export const getChanges = (
    round: FinalRound,
    entries: EnteredResult[],
    count: number
): ResultChange[] => {
    const roundAfter = (entered: number): FinalRound => ({
        ...round,
        finalists: round.finalists.map((finalist) => ({
            ...finalist,
            results: entries
                .slice(0, entered)
                .filter((entry) => entry.finalistId === finalist.id)
                .map((entry) => entry.result),
        })),
    });
    const byId = (standings: Standing[]) =>
        new Map(standings.map((s) => [s.finalist.id, s]));

    const first = Math.max(0, entries.length - count);
    let before = byId(getStandings(roundAfter(first)));
    const changes: ResultChange[] = [];
    entries.slice(first).forEach((entry, index) => {
        const after = byId(getStandings(roundAfter(first + index + 1)));
        const now = after.get(entry.finalistId);
        const settled = (
            isNew: (was: Standing, is: Standing) => boolean
        ): Finalist[] =>
            [...after.values()]
                .filter((is) => {
                    const was = before.get(is.finalist.id);
                    return was !== undefined && isNew(was, is);
                })
                .map((is) => is.finalist);
        if (now) {
            changes.push({
                entry,
                finalist: now.finalist,
                solve: now.finalist.results.length,
                from: before.get(entry.finalistId)?.place ?? null,
                to: now.place,
                average: now.average,
                settled: {
                    sureToWin: settled(
                        (was, is) => was.win !== "sure" && is.win === "sure"
                    ),
                    surePodium: settled(
                        (was, is) =>
                            was.podium !== "sure" &&
                            is.podium === "sure" &&
                            is.win !== "sure"
                    ),
                    outOfPodium: settled(
                        (was, is) =>
                            was.podium === "open" && is.podium === "out"
                    ),
                    outOfWin: settled(
                        (was, is) =>
                            was.win === "open" &&
                            is.win === "out" &&
                            is.podium !== "out"
                    ),
                },
            });
        }
        before = after;
    });
    return changes.reverse();
};
