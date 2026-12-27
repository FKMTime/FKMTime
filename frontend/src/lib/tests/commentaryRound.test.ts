import { describe, expect, it } from "vitest";
import { Competition as WCIF, Round as WcifRound } from "wcif-helpers";

import {
    getCommentaryRound,
    getCommentaryView,
    getCommentatorFinals,
    getEnteredResults,
    getPlaceTargets,
    getRecordHighlight,
    getRivals,
    getViewAfter,
    pickFinal,
    RoundPersonalBest,
} from "@/lib/commentaryRound";
import { ordinal, shortNames } from "@/lib/commentaryText";
import { DNF_VALUE } from "@/lib/constants";
import { Attempt, AttemptStatus, AttemptType, Result } from "@/lib/interfaces";
import { PublicRecords } from "@/lib/liveRecords";

const FINAL = {
    id: "333-r2",
    format: "a",
    cutoff: null,
} as unknown as WcifRound;

const at = (minute: number) => new Date(Date.UTC(2030, 0, 5, 12, minute));

const attempt = (
    attemptNumber: number,
    value: number,
    minute: number,
    extra: Partial<Attempt> = {}
) =>
    ({
        id: `a${minute}`,
        attemptNumber,
        value,
        penalty: 0,
        replacedBy: null,
        status: AttemptStatus.STANDARD,
        type: AttemptType.STANDARD_ATTEMPT,
        createdAt: at(minute).toISOString(),
        ...extra,
    }) as Attempt;

const result = (id: string, attempts: Attempt[], extra: Partial<Result> = {}) =>
    ({
        id: `r-${id}`,
        person: { id, name: `${id} Quellbrook`, countryIso2: "PL" },
        attempts,
        ...extra,
    }) as unknown as Result;

const bests = (
    id: string,
    single: number | null = null,
    average: number | null = null,
    canCompete = true
): RoundPersonalBest => ({
    person: {
        id,
        name: `${id} Quellbrook`,
        registrantId: 1,
        countryIso2: "PL",
        canCompete,
    },
    personalBest: { single, average },
    career: null,
});

const solves = (values: number[], from = 0) =>
    values.map((value, i) =>
        value < 0
            ? attempt(i + 1, 0, from + i, { penalty: value })
            : attempt(i + 1, value, from + i)
    );

const records: PublicRecords = {
    fetchedAt: null,
    continents: { PL: "_Europe" },
    records: [
        ["world", "world", 400, 500],
        ["continent", "_Europe", 450, 550],
        ["country", "PL", 480, 700],
    ]
        .flatMap(([scope, regionId, single, average]) => [
            { type: "single", value: single, scope, regionId },
            { type: "average", value: average, scope, regionId },
        ])
        .map((r) => ({
            ...r,
            eventId: "333",
            setHere: false,
        })) as PublicRecords["records"],
};

const viewOf = (people: RoundPersonalBest[], results: Result[]) =>
    getCommentaryView(getCommentaryRound(FINAL, people, results), records);

describe("getCommentatorFinals", () => {
    it("lists each event's last round, only when it is ranked by times", () => {
        const wcif = {
            events: [
                {
                    id: "333",
                    rounds: [
                        { id: "333-r1", format: "a" },
                        { id: "333-r2", format: "a" },
                    ],
                },
                { id: "333oh", rounds: [{ id: "333oh-r1", format: "h" }] },
                { id: "333mbf", rounds: [{ id: "333mbf-r1", format: "1" }] },
                { id: "333fm", rounds: [{ id: "333fm-r1", format: "m" }] },
                { id: "444bf", rounds: [{ id: "444bf-r1", format: "3" }] },
            ],
        } as unknown as WCIF;
        expect(getCommentatorFinals(wcif).map((r) => r.id)).toEqual([
            "333-r2",
            "444bf-r1",
        ]);
    });
});

describe("pickFinal", () => {
    const activity = (activityCode: string, hour: number) => ({
        activityCode,
        startTime: new Date(Date.UTC(2030, 0, 5, hour)).toISOString(),
    });
    const wcif = {
        events: ["222", "333", "pyram"].map((id) => ({
            id,
            rounds: [{ id: `${id}-r1`, format: "a" }],
        })),
        schedule: {
            venues: [
                {
                    rooms: [
                        {
                            activities: [
                                activity("333-r1", 10),
                                activity("222-r1", 12),
                                activity("pyram-r1", 14),
                            ],
                        },
                    ],
                },
            ],
        },
    } as unknown as WCIF;
    const hour = (h: number) => new Date(Date.UTC(2030, 0, 5, h));

    it("opens the running final whose solve was entered last", () => {
        expect(
            pickFinal(
                wcif,
                [
                    {
                        roundId: "222-r1",
                        results: [result("a", solves([900]))],
                    },
                    {
                        roundId: "333-r1",
                        results: [result("a", solves([900], 5))],
                    },
                    { roundId: "pyram-r1", results: [] },
                ],
                hour(9)
            )
        ).toBe("333-r1");
    });

    it("opens the next one on the schedule when none is running", () => {
        expect(pickFinal(wcif, [], hour(11))).toBe("222-r1");
        expect(pickFinal(wcif, [], hour(20))).toBe("pyram-r1");
    });
});

describe("getCommentaryRound", () => {
    it("keeps people who haven't started, but not those who left", () => {
        const round = getCommentaryRound(
            FINAL,
            [
                bests("Ana", 700),
                bests("Bo"),
                bests("Cy", null, null, false),
                bests("Di"),
            ],
            [
                result("Ana", solves([800, 810])),
                result("Di", solves([700]), { removedAt: at(1) }),
            ]
        );
        expect(
            round.finalists.map((f) => [f.id, f.results, f.personalBest.single])
        ).toEqual([
            ["Ana", [800, 810], 700],
            ["Bo", [], null],
        ]);
    });

    it("counts penalties, and an extra instead of what it replaced", () => {
        const { finalists } = getCommentaryRound(
            FINAL,
            [bests("Ana")],
            [
                result("Ana", [
                    attempt(1, 700, 1, { penalty: 2 }),
                    attempt(2, 650, 2, { penalty: DNF_VALUE }),
                    attempt(3, 500, 3, {
                        status: AttemptStatus.EXTRA_GIVEN,
                        replacedBy: 1,
                    }),
                    attempt(1, 720, 5, { type: AttemptType.EXTRA_ATTEMPT }),
                    attempt(4, 0, 4, { penalty: -2 }),
                ]),
            ]
        );
        expect(finalists[0].results).toEqual([900, DNF_VALUE, 720, -2]);
    });
});

describe("getEnteredResults", () => {
    it("puts everyone's results in the order they were entered", () => {
        expect(
            getEnteredResults([
                result("Ana", [attempt(1, 800, 1), attempt(2, 810, 4)]),
                result("Bo", [attempt(1, 900, 2), attempt(2, 910, 3)]),
                result("Di", [attempt(1, 700, 0)], { removedAt: at(9) }),
            ]).map((e) => [e.finalistId, e.result])
        ).toEqual([
            ["Ana", 800],
            ["Bo", 900],
            ["Bo", 910],
            ["Ana", 810],
        ]);
    });
});

describe("getCommentaryView", () => {
    it("compares places with the last solve that everyone has made", () => {
        const people = [bests("Ana"), bests("Bo")];
        const moved = (ana: number[], bo: number[]) =>
            Object.fromEntries(
                viewOf(people, [
                    result("Ana", solves(ana)),
                    result("Bo", solves(bo, 10)),
                ]).rows.map((row) => [row.finalist.id, row.moved])
            );
        expect(moved([800], [900])).toEqual({ Ana: 0, Bo: 0 });
        // Everyone has made solve 2: compared with solve 1
        expect(moved([800, 1200], [900, 910])).toEqual({ Ana: -1, Bo: 1 });
        // Bo is a solve ahead: compared with solve 1, which both have
        expect(moved([800], [900, 600])).toEqual({ Ana: -1, Bo: 1 });
    });

    it("counts the solves still to come", () => {
        const view = viewOf(
            [bests("Ana"), bests("Bo")],
            [result("Ana", solves([800, 810, 820]))]
        );
        expect(view.toGo).toBe(2 + 5);
    });

    it("tags records and personal bests set in the round", () => {
        const [row] = viewOf(
            [bests("Ana", 800, 900)],
            [result("Ana", solves([790, 795, 470, 640, 660]))]
        ).rows;
        expect(row.set).toEqual([
            { tag: "PR", type: "single", solve: 0 },
            { tag: "NR", type: "single", solve: 2 },
            { tag: "NR", type: "average", solve: null },
        ]);
    });

    it("shows what a stopped time would change without entering it", () => {
        const view = viewOf(
            [bests("Ana"), bests("Bo")],
            [
                result("Ana", solves([800, 800, 800, 800, 800])),
                result("Bo", solves([810, 810, 790, 790], 10)),
            ]
        );
        const after = getViewAfter(view, "Bo", 780, records);
        expect(after.rows[0].finalist.id).toBe("Bo");
        expect(after.toGo).toBe(0);
        expect(view.rows[0].finalist.id).toBe("Bo");
        expect(view.toGo).toBe(1);
    });
});

describe("live targets", () => {
    const people = ["Ana", "Bo", "Cy", "Di"].map((id) => bests(id, 600, 720));
    const view = viewOf(people, [
        result("Ana", solves([800, 800, 800, 800, 800])),
        result("Bo", solves([820, 820, 820, 820, 820])),
        result("Cy", solves([840, 840, 840, 840, 840])),
        result("Di", solves([700, 810, 860, 900])),
    ]);
    const di = view.rows.find((row) => row.finalist.id === "Di")!;

    it("gives a time for each place, the fastest first", () => {
        const targets = getPlaceTargets(di);
        expect(targets.map((t) => t.place)).toEqual([1, 2, 3]);
        const times = targets.map((t) =>
            t.need.kind === "time" ? t.need.value : null
        );
        // 7.29 + 8.10 + 8.60 is 7.9967, so 8.00: a tie Di wins on the single
        expect(times).toEqual(
            [730, 790, 850].map((t) => expect.closeTo(t, -1))
        );
        // One hundredth slower no longer brings the place
        for (const target of targets) {
            if (target.need.kind !== "time") continue;
            const placeWith = (time: number) =>
                getViewAfter(view, "Di", time, records).rows.find(
                    (row) => row.finalist.id === "Di"
                )?.place;
            expect(placeWith(target.need.value)).toBe(target.place);
            expect(placeWith(target.need.value + 1)).toBeGreaterThan(
                target.place!
            );
        }
    });

    it("names who each time passes", () => {
        const [win] = getPlaceTargets(di);
        const limit = win.need.kind === "time" ? win.need.value : 0;
        expect(getRivals(view.round, "Di", limit).map((f) => f.id)).toEqual([
            "Ana",
        ]);
    });

    it("prefers a national average, then a personal one", () => {
        const rowWith = (results: number[], single: number, average: number) =>
            viewOf(
                [bests("Ana", single, average), bests("Bo")],
                [result("Ana", solves(results))]
            ).rows.find((row) => row.finalist.id === "Ana")!;
        // 7.00 is the national average
        expect(
            getRecordHighlight(rowWith([650, 700, 710, 720], 600, 720), true)
                ?.record
        ).toEqual({ tag: "NR", type: "average" });
        // It can't be reached any more, but a personal average can
        expect(
            getRecordHighlight(rowWith([740, 760, 780, 800], 600, 780), true)
                ?.record
        ).toEqual({ tag: "PR", type: "average" });
        // A personal single only fills in with no place at stake
        const early = rowWith([900], 600, 780);
        expect(getRecordHighlight(early, true)).toBeNull();
        expect(getRecordHighlight(early, false)?.record).toEqual({
            tag: "PR",
            type: "single",
        });
    });

    it("mentions a national single within 5% of the best", () => {
        const near = viewOf(
            [bests("Ana", 500, 780)],
            [result("Ana", solves([900]))]
        ).rows[0];
        expect(getRecordHighlight(near, true)?.record).toEqual({
            tag: "NR",
            type: "single",
        });
    });
});

describe("wording", () => {
    it("writes places as ordinals", () => {
        expect([1, 2, 3, 4, 11, 12, 13, 21].map(ordinal)).toEqual([
            "1st",
            "2nd",
            "3rd",
            "4th",
            "11th",
            "12th",
            "13th",
            "21st",
        ]);
    });

    it("uses full names for people who share a first name", () => {
        const person = (id: string, name: string) => ({
            id,
            name,
            results: [],
            personalBest: { single: null, average: null },
        });
        const everyone = [
            person("1", "Mira Quellbrook"),
            person("2", "Mira Ostrander"),
            person("3", "Konrad Tilsley"),
        ];
        expect(shortNames(everyone.slice(1), everyone)).toEqual([
            "Mira Ostrander",
            "Konrad",
        ]);
    });
});
