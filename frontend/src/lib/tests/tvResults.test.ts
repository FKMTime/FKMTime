import { describe, expect, it } from "vitest";
import { Competition as WCIF } from "wcif-helpers";

import { Attempt } from "../interfaces";
import { RankedResult } from "../ranking";
import { createAdvancingCheck, tvResultPages, wcaEncoded } from "../tvResults";

const row = (position: number | null, average: number | null = null) =>
    ({
        result: { id: `r${position}` },
        position,
        submitted: average ? [{ value: average, penalty: 0 }] : [],
        average,
    }) as unknown as RankedResult;

const ranked = (count: number) =>
    Array.from({ length: count }, (_, i) => row(i + 1, 1000 + i * 100));

const wcifWith = (nextRound: object | null) =>
    ({
        events: [
            {
                id: "333",
                rounds: [
                    { id: "333-r1", format: "a" },
                    ...(nextRound
                        ? [
                              {
                                  id: "333-r2",
                                  format: "a",
                                  participationRuleset: {
                                      participationSource: nextRound,
                                  },
                              },
                          ]
                        : []),
                ],
            },
        ],
    }) as unknown as WCIF;

const advancing = (wcif: WCIF, roundId: string, rows: RankedResult[]) => {
    const check = createAdvancingCheck(wcif, roundId, rows, "a");
    return rows.filter(check).map((r) => r.position);
};

describe("createAdvancingCheck", () => {
    it("marks the top of a ranking cut", () => {
        const wcif = wcifWith({
            type: "round",
            roundId: "333-r1",
            resultCondition: { type: "ranking", scope: "average", value: 2 },
        });
        expect(advancing(wcif, "333-r1", ranked(8))).toEqual([1, 2]);
    });

    it("works a percent cut out from the competitors so far", () => {
        const wcif = wcifWith({
            type: "round",
            roundId: "333-r1",
            resultCondition: { type: "percent", scope: "average", value: 50 },
        });
        expect(advancing(wcif, "333-r1", ranked(9))).toEqual([1, 2, 3, 4]);
    });

    it("keeps a result cut to the results under it", () => {
        const wcif = wcifWith({
            type: "round",
            roundId: "333-r1",
            resultCondition: {
                type: "resultAchieved",
                scope: "average",
                value: 1200,
            },
        });
        // Everyone's best single beats the limit. Only the first average does.
        const rows = [1100, 1200, 1300].map((average, i) => ({
            ...row(i + 1, 1000),
            average,
        }));
        expect(advancing(wcif, "333-r1", rows)).toEqual([1]);
    });

    it("never lets more than three quarters through", () => {
        const wcif = wcifWith({
            type: "round",
            roundId: "333-r1",
            resultCondition: { type: "ranking", scope: "average", value: 16 },
        });
        expect(advancing(wcif, "333-r1", ranked(7))).toEqual([1, 2, 3, 4, 5]);
    });

    it("marks a final's podium", () => {
        expect(advancing(wcifWith(null), "333-r1", ranked(6))).toEqual([
            1, 2, 3,
        ]);
    });

    it("marks nobody when the cut is shared with linked rounds", () => {
        const wcif = wcifWith({
            type: "linkedRounds",
            roundIds: ["333-r1"],
            resultCondition: { type: "ranking", scope: "average", value: 3 },
        });
        expect(advancing(wcif, "333-r1", ranked(8))).toEqual([]);
    });

    it("leaves out competitors with no attempts yet", () => {
        expect(
            advancing(wcifWith(null), "333-r1", [row(1, 900), row(null)])
        ).toEqual([1]);
    });
});

describe("tvResultPages", () => {
    it("takes 13 rows a page, or just the first with Top only", () => {
        expect(tvResultPages(0, false)).toBe(1);
        expect(tvResultPages(13, false)).toBe(1);
        expect(tvResultPages(14, false)).toBe(2);
        expect(tvResultPages(40, true)).toBe(1);
    });
});

describe("wcaEncoded", () => {
    it("adds +2 and encodes DNF and DNS", () => {
        expect(wcaEncoded({ value: 1000, penalty: 2 } as Attempt)).toBe(1200);
        expect(wcaEncoded({ value: 1000, penalty: -1 } as Attempt)).toBe(-1);
        expect(wcaEncoded({ value: 0, penalty: -2 } as Attempt)).toBe(-2);
    });
});
