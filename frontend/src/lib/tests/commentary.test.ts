import {
    Finalist,
    FinalRound,
    getChanges,
    getPlaceTarget,
    getRecordTargets,
    getStandings,
    Need,
    needsPersonalBest,
    withNextResult,
} from "@/lib/commentary";
import { DNF_VALUE } from "@/lib/constants";
import { solveSlots } from "@/lib/liveForecast";

const finalist = (
    id: string,
    results: number[],
    single: number | null = null,
    average: number | null = null
): Finalist => ({ id, name: id, results, personalBest: { single, average } });

const roundOf = (
    format: string,
    finalists: Finalist[],
    cutoff: FinalRound["cutoff"] = null
): FinalRound => ({ format, finalists, cutoff });

const standingOf = (round: FinalRound, id: string) =>
    getStandings(round).find((s) => s.finalist.id === id)!;

// Ranking written a second time, so the tests don't trust the code under test
const rankValue = (result: number) => (result > 0 ? result : Infinity);
const plainKey = (round: FinalRound, results: number[]) => {
    const sorted = results.map(rankValue).sort((a, b) => a - b);
    const best = sorted[0] ?? Infinity;
    if (round.format !== "a" && round.format !== "m") return [best];
    const kept = round.format === "a" ? sorted.slice(1, 4) : sorted;
    const { cutoff } = round;
    const missed =
        cutoff !== null &&
        Math.min(...results.slice(0, cutoff.numberOfAttempts).map(rankValue)) >=
            cutoff.resultValue;
    if (missed) return [Infinity, best];
    return [Math.round(kept.reduce((a, b) => a + b, 0) / 3), best];
};
const isAhead = (a: number[], b: number[]) =>
    a[0] !== b[0] ? a[0] < b[0] : a.length > 1 && a[1] < b[1];
const isLevel = (a: number[], b: number[]) =>
    a.every((value, i) => value === b[i]);

// A fixed seed: a failure is the same failure on the next run
const createRandom = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
};

const randomRound = (random: () => number): FinalRound => {
    const format = ["a", "a", "a", "m", "3", "2", "1", "5"][
        Math.floor(random() * 8)
    ];
    const slots = solveSlots(format);
    // Close results make ties and hundredths matter
    const spread = random() < 0.5 ? 12 : 300;
    const cutoff =
        slots > 2 && random() < 0.3
            ? {
                  numberOfAttempts: format === "m" ? 1 : 2,
                  resultValue: 700 + Math.floor(spread / 2),
              }
            : null;
    const progress = Math.floor(random() * (slots + 1));
    const finalists = Array.from(
        { length: 1 + Math.floor(random() * 6) },
        (_, i) => {
            const made = Math.min(
                slots,
                Math.max(0, progress - Math.floor(random() * 2))
            );
            return finalist(
                `p${i}`,
                solve(random, spread, made, slots, cutoff, [])
            );
        }
    );
    return { format, cutoff, finalists };
};

/** Adds solves until `upTo`, stopping at a missed cutoff */
const solve = (
    random: () => number,
    spread: number,
    upTo: number,
    slots: number,
    cutoff: FinalRound["cutoff"],
    from: number[],
    pick?: number
) => {
    const results = [...from];
    while (results.length < Math.min(upTo, slots)) {
        if (
            cutoff &&
            results.length === cutoff.numberOfAttempts &&
            Math.min(...results.map(rankValue)) >= cutoff.resultValue
        )
            break;
        results.push(
            pick ??
                (random() < 0.15
                    ? DNF_VALUE
                    : 700 + Math.floor(random() * spread))
        );
    }
    return results;
};

describe("who is still in it", () => {
    it("never contradicts how a round can end", () => {
        const random = createRandom(35);
        const wrong: string[] = [];
        for (let r = 0; r < 1500; r++) {
            const round = randomRound(random);
            const slots = solveSlots(round.format);
            const standings = getStandings(round);
            for (let e = 0; e < 40; e++) {
                const lucky = Math.floor(random() * round.finalists.length);
                const endings = round.finalists.map((f, i) => {
                    // Extremes for a third of the endings each way
                    const pick =
                        e % 3 === 0
                            ? i === lucky
                                ? 1
                                : DNF_VALUE
                            : e % 3 === 1
                              ? i === lucky
                                  ? DNF_VALUE
                                  : 1
                              : undefined;
                    return plainKey(
                        round,
                        solve(
                            random,
                            300,
                            slots,
                            slots,
                            round.cutoff,
                            f.results,
                            pick
                        )
                    );
                });
                round.finalists.forEach((f, i) => {
                    const mine = endings[i];
                    const place =
                        1 + endings.filter((k) => isAhead(k, mine)).length;
                    const standing = standings.find((s) => s.finalist === f)!;
                    for (const [chance, places] of [
                        [standing.win, 1],
                        [standing.podium, 3],
                    ] as const) {
                        const reached =
                            mine[mine.length - 1] !== Infinity &&
                            place <= places;
                        if (
                            (chance === "sure" && !reached) ||
                            (chance === "out" && reached)
                        )
                            wrong.push(JSON.stringify({ round, f, places }));
                    }
                });
            }
        }
        expect(wrong).toEqual([]);
    });

    it("waits for someone who hasn't started", () => {
        const done = finalist("Mira", [700, 710, 720, 730, 740]);
        expect(standingOf(roundOf("a", [done]), "Mira").win).toBe("sure");
        const round = roundOf("a", [done, finalist("Hugo", [])]);
        expect(standingOf(round, "Mira").win).toBe("open");
        expect(standingOf(round, "Hugo").place).toBeNull();
    });

    it("promises no podium place without a finished solve", () => {
        const round = roundOf("3", [
            finalist("Mira", [2400, 2500]),
            finalist("Hugo", [2600, 2700]),
            finalist("Lena", [DNF_VALUE, DNF_VALUE]),
        ]);
        expect(standingOf(round, "Lena").podium).toBe("open");
        const over = withNextResult(round, "Lena", DNF_VALUE);
        expect(standingOf(over, "Lena").podium).toBe("out");
    });

    it("has no podium with fewer than three people", () => {
        const round = roundOf("a", [
            finalist("Mira", []),
            finalist("Hugo", []),
        ]);
        expect(standingOf(round, "Mira").podium).toBeNull();
        expect(getPlaceTarget(round, "Mira", 3)).toBeNull();
    });

    it("counts someone who missed the cutoff as finished", () => {
        const cutoff = { numberOfAttempts: 2, resultValue: 800 };
        const round = roundOf(
            "a",
            [
                finalist("Mira", [700, 710, 720, 730, 740]),
                // Equalling the cutoff doesn't meet it
                finalist("Hugo", [800, 900]),
            ],
            cutoff
        );
        expect(standingOf(round, "Hugo")).toMatchObject({
            isDone: true,
            average: null,
            win: "out",
        });
        expect(standingOf(round, "Mira").win).toBe("sure");
        // Hugo doesn't hold back the places after each solve
        expect(standingOf(round, "Mira").placesBySolve).toHaveLength(5);
    });
});

describe("the time needed", () => {
    it("is enough, and 0.01 slower isn't", () => {
        const random = createRandom(2026);
        const wrong: string[] = [];
        let times = 0;
        for (let r = 0; r < 4000; r++) {
            const round = randomRound(random);
            // As if the others were done: their results stand
            const slots = solveSlots(round.format);
            const others = round.finalists.slice(1).map((f) => ({
                ...f,
                results: solve(
                    random,
                    40,
                    slots,
                    slots,
                    round.cutoff,
                    f.results
                ),
            }));
            const me = {
                ...round.finalists[0],
                results: solve(
                    random,
                    40,
                    slots - 1,
                    slots,
                    round.cutoff,
                    round.finalists[0].results.slice(0, slots - 1)
                ),
            };
            const final = { ...round, finalists: [me, ...others] };
            for (const places of [1, 2, 3]) {
                const target = getPlaceTarget(final, me.id, places);
                if (!target?.need) continue;
                const gets = (result: number) => {
                    const mine = plainKey(final, [...me.results, result]);
                    return (
                        mine[mine.length - 1] !== Infinity &&
                        others
                            .map((o) => plainKey(final, o.results))
                            .filter((k) => isAhead(k, mine) || isLevel(k, mine))
                            .length < places
                    );
                };
                const { need } = target;
                const isRight =
                    need.kind === "sure"
                        ? gets(DNF_VALUE)
                        : need.kind === "none"
                          ? !gets(1)
                          : need.kind === "finish"
                            ? gets(300_000) && !gets(DNF_VALUE)
                            : gets(need.value) && !gets(need.value + 1);
                if (need.kind === "time") times++;
                // Everyone else is done, so nothing can change it
                if (!isRight || target.isProjected)
                    wrong.push(JSON.stringify({ final, places, target }));
            }
        }
        expect(wrong).toEqual([]);
        expect(times).toBeGreaterThan(500);
    });

    const race = roundOf("a", [
        finalist("Mira", [721, 688, 745, 702, 719], 592),
        finalist("Jarek", [760, 642, 715, 733], 631),
        finalist("Selma", [755, 710, 742, 699], 640),
        finalist("Konrad", [810, 766, 705, 771, 735], 655),
    ]);

    it("is projected while someone still solving can change it", () => {
        // Second place means passing Jarek's 7.24 so far, which can change:
        // (7.10 + 7.18 + 7.42) / 3 is 7.23
        expect(getPlaceTarget(race, "Selma", 2)).toMatchObject({
            chance: "open",
            need: { kind: "time", value: 718 },
            isProjected: true,
        });
    });

    it("isn't given before the last solve", () => {
        const round = roundOf("a", [
            finalist("Mira", [721, 688, 745]),
            finalist("Hugo", [718, 865, 884]),
        ]);
        expect(getPlaceTarget(round, "Hugo", 1)).toMatchObject({
            chance: "open",
            need: null,
            certain: null,
            isProjected: false,
        });
    });

    it("names who has to slip when no solve is fast enough", () => {
        const round = roundOf("a", [
            finalist("Mira", [600, 610, DNF_VALUE, 630]),
            finalist("Hugo", [900, 910, 920, 930]),
        ]);
        const target = getPlaceTarget(round, "Hugo", 1);
        expect(target).toMatchObject({
            chance: "open",
            need: { kind: "none" },
            mustSlip: 1,
        });
        expect(target?.blockers.map((f) => f.name)).toEqual(["Mira"]);
    });

    it("says when it is faster than the person ever solved", () => {
        const [, , selma] = race.finalists;
        const time = (value: number): Need => ({ kind: "time", value });
        expect(needsPersonalBest(selma, time(639))).toBe(true);
        expect(needsPersonalBest(selma, time(640))).toBe(false);
        expect(needsPersonalBest(finalist("New", [900]), time(1))).toBe(false);
    });
});

describe("standings during a final", () => {
    it("ranks by the average so far and gives the range before the last solve", () => {
        const round = roundOf("a", [
            finalist("Selma", [755, 710, 742, 699]),
            finalist("Mira", [721, 688, 745, 702, 719]),
        ]);
        expect(
            getStandings(round).map((s) => [
                s.finalist.name,
                s.place,
                s.average,
            ])
        ).toEqual([
            ["Mira", 1, 714],
            ["Selma", 2, 726],
        ]);
        expect(standingOf(round, "Selma").range).toEqual({
            best: 717,
            worst: 736,
        });
        expect(standingOf(round, "Mira").range).toBeNull();
    });

    it("shares a place on a full tie", () => {
        const round = roundOf("3", [
            finalist("Hugo", [2400]),
            finalist("Lena", [2400]),
            finalist("Ida", [2500]),
        ]);
        expect(getStandings(round).map((s) => s.place)).toEqual([1, 1, 3]);
    });

    it("gives a place after a solve only once everyone has made it", () => {
        const round = roundOf("a", [
            finalist("Mira", [721, 688]),
            finalist("Hugo", [700]),
        ]);
        expect(standingOf(round, "Mira").placesBySolve).toEqual([2]);
    });
});

describe("the time needed for a record", () => {
    const oskar = finalist("Oskar", [695, 740, 671, 788], 598, 709);
    const round = roundOf("a", [oskar]);

    it("ties a record but has to beat a personal best", () => {
        const [national, personal] = getRecordTargets(round, oskar, [
            { tag: "NR", single: 566, average: 701 },
        ]);
        expect(national.single).toEqual({ kind: "time", value: 566 });
        expect(personal.single).toEqual({ kind: "time", value: 597 });
        // (6.95 + 7.40 + x) / 3 rounds to 7.08 up to 6.90
        expect(personal.average).toEqual({ kind: "time", value: 690 });
        // The best average still possible is 7.02
        expect(national.average).toEqual({ kind: "none" });
    });

    it("is sure when even a DNF sets the record", () => {
        const [national] = getRecordTargets(round, oskar, [
            { tag: "NR", single: null, average: 800 },
        ]);
        expect(national).toEqual({
            tag: "NR",
            single: null,
            average: { kind: "sure" },
        });
    });

    it("gives no average before the last solve, and nothing after it", () => {
        const early = { ...oskar, results: [695, 740] };
        expect(getRecordTargets(round, early, [])).toEqual([
            { tag: "PR", single: { kind: "time", value: 597 }, average: null },
        ]);
        const done = { ...oskar, results: [695, 740, 671, 788, 712] };
        expect(getRecordTargets(round, done, [])).toEqual([]);
    });

    it("has to beat a personal best set earlier in the round", () => {
        const better = { ...oskar, results: [580] };
        expect(getRecordTargets(round, better, [])[0].single).toEqual({
            kind: "time",
            value: 579,
        });
    });
});

describe("what changed", () => {
    const round = roundOf("3", [
        finalist("Hugo", []),
        finalist("Lena", []),
        finalist("Ida", []),
        finalist("Nadia", []),
    ]);
    const entries = [
        ["Hugo", 2400],
        ["Lena", 2500],
        ["Ida", 2600],
        ["Nadia", 2700],
        ["Hugo", 2300],
        ["Lena", 2500],
        ["Ida", 2600],
        ["Nadia", 2700],
        ["Nadia", 2200],
        ["Ida", DNF_VALUE],
        ["Lena", DNF_VALUE],
        ["Hugo", DNF_VALUE],
    ].map(([id, result]) => ({
        finalistId: id as string,
        result: result as number,
    }));
    const names = (finalists: Finalist[]) => finalists.map((f) => f.name);

    it("gives the move and what it settled, newest first", () => {
        const [last, , ida, nadia] = getChanges(round, entries, 4);
        expect(names(last.settled.sureToWin)).toEqual(["Nadia"]);
        expect(names(last.settled.outOfWin)).toEqual(["Hugo"]);
        expect(names(ida.settled.outOfPodium)).toEqual(["Ida"]);
        expect(nadia).toMatchObject({ from: 4, to: 1, solve: 3 });
    });

    it("changes later lines when an earlier result is corrected", () => {
        const corrected = entries.map((entry, i) =>
            i === 4 ? { ...entry, result: 2100 } : entry
        );
        expect(getChanges(round, corrected, 4)[3]).toMatchObject({
            from: 4,
            to: 2,
        });
    });

    it("starts from no place", () => {
        expect(getChanges(round, entries.slice(0, 1), 8)).toMatchObject([
            { from: null, to: 1, solve: 1 },
        ]);
    });
});
