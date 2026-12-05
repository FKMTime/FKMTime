import { describe, expect, it } from "vitest";

import {
    applyArrangement,
    arrangementFromRows,
    arrangementOf,
    arrangementUsing,
    arrangementUsingFor,
    attemptRowsOf,
    attemptTimeText,
    describeArrangementChanges,
    moveReorderRow,
    NOT_COUNTED_LINE,
    reorderRowsOf,
    stepReorderRow,
} from "./attemptChains";
import { DNF_VALUE, DNS_VALUE } from "./constants";
import { Attempt, AttemptStatus, AttemptType } from "./interfaces";

const standard = (n: number, overrides: Partial<Attempt> = {}): Attempt =>
    ({
        id: `s${n}`,
        attemptNumber: n,
        type: AttemptType.STANDARD_ATTEMPT,
        status: AttemptStatus.STANDARD,
        replacedBy: null,
        penalty: 0,
        value: 1000 + n * 100,
        ...overrides,
    }) as Attempt;

const extra = (n: number, overrides: Partial<Attempt> = {}): Attempt =>
    standard(n, {
        id: `e${n}`,
        type: AttemptType.EXTRA_ATTEMPT,
        value: 2000 + n * 100,
        ...overrides,
    });

const redoneBy = (n: number) => ({
    replacedBy: n,
    status: AttemptStatus.EXTRA_GIVEN,
});

const waiting = { status: AttemptStatus.EXTRA_GIVEN, replacedBy: null };

/** Attempt 2 redone by extra 1, which extra 2 redid; extra 3 counts nowhere */
const nested = [
    standard(1),
    standard(2, redoneBy(1)),
    extra(1, redoneBy(2)),
    extra(2),
    extra(3),
];

const summary = (attempts: Attempt[], maxAttempts: number) =>
    attemptRowsOf(attempts, maxAttempts).map((row) =>
        row.attempt
            ? `${row.attempt.id}@${row.position}/${row.level}${row.counts ? " counts" : ""}`
            : `— @${row.position}`
    );

describe("attemptRowsOf", () => {
    it("nests each redo under what it redid, extras that count nowhere last", () => {
        expect(summary(nested, 3)).toEqual([
            "s1@1/0 counts",
            "s2@2/0",
            "e1@2/1",
            "e2@2/2 counts",
            "— @3",
            "e3@null/0",
        ]);
    });

    it("marks the rows a line goes on down from", () => {
        expect(
            attemptRowsOf(nested, 2).map((row) => row.attempt && row.hasChild)
        ).toEqual([false, true, true, false, false]);
    });

    it("counts nothing for an attempt still waiting for its extra", () => {
        expect(summary([standard(1, waiting)], 1)).toEqual(["s1@1/0"]);
    });
});

describe("arrangementOf", () => {
    it("lists each attempt's chain and the extras that count nowhere", () => {
        expect(arrangementOf(nested)).toEqual({
            attempts: [{ chain: ["s1"] }, { chain: ["s2", "e1", "e2"] }],
            notCounted: ["e3"],
        });
    });

    it("keeps an attempt waiting for its extra", () => {
        expect(arrangementOf([standard(1, waiting)]).attempts).toEqual([
            { chain: ["s1"], waitsForExtra: true },
        ]);
    });
});

describe("arrangementUsing", () => {
    it("moves an extra to the end of its attempt's redos", () => {
        expect(arrangementUsing(nested, "e1")).toEqual({
            attempts: [{ chain: ["s1"] }, { chain: ["s2", "e2", "e1"] }],
            notCounted: ["e3"],
        });
    });

    it("sends the attempt's extras to Not counted when the attempt is used", () => {
        expect(arrangementUsing(nested, "s2")).toEqual({
            attempts: [{ chain: ["s1"] }, { chain: ["s2"] }],
            notCounted: ["e3", "e1", "e2"],
        });
    });

    it("stops waiting for an extra when the attempt itself is used", () => {
        expect(arrangementUsing([standard(1, waiting)], "s1").attempts).toEqual(
            [{ chain: ["s1"] }]
        );
    });
});

describe("applyArrangement", () => {
    it("renumbers attempts by position and links each chain", () => {
        const after = applyArrangement(nested, {
            attempts: [{ chain: ["s2", "e2"] }, { chain: ["s1", "e1"] }],
            notCounted: ["e3"],
        });
        const byId = Object.fromEntries(after.map((a) => [a.id, a]));
        expect(byId.s2).toMatchObject({ attemptNumber: 1, replacedBy: 2 });
        expect(byId.s1).toMatchObject({
            attemptNumber: 2,
            replacedBy: 1,
            status: AttemptStatus.EXTRA_GIVEN,
        });
        expect(byId.e1).toMatchObject({
            replacedBy: null,
            status: AttemptStatus.STANDARD,
        });
        expect(byId.e2.replacedBy).toBeNull();
    });
});

describe("describeArrangementChanges", () => {
    it("says which attempt's time changes", () => {
        expect(
            describeArrangementChanges(
                nested,
                arrangementUsing(nested, "e1"),
                3
            )
        ).toEqual(["Attempt 2: 22.00 → 21.00"]);
    });

    it("says nothing when the times stay", () => {
        expect(
            describeArrangementChanges(nested, arrangementOf(nested), 3)
        ).toEqual([]);
    });
});

describe("attemptTimeText", () => {
    it.each([
        [{ value: 1036, penalty: 2 }, "10.36+2 = 12.36"],
        [{ value: 977, penalty: DNF_VALUE }, "DNF (9.77)"],
        [{ value: 0, penalty: DNF_VALUE }, "DNF"],
        [{ value: 0, penalty: DNS_VALUE }, "DNS"],
        [{ value: 0, status: AttemptStatus.SCRAMBLED }, "—"],
        [{ value: 1184 }, "11.84"],
    ])("writes %o as %s", (overrides, text) => {
        expect(attemptTimeText(standard(1, overrides))).toBe(text);
    });
});

describe("arrangementUsingFor", () => {
    it("makes an extra that counts nowhere the attempt's latest redo", () => {
        expect(arrangementUsingFor(nested, "e3", 1)).toEqual({
            attempts: [{ chain: ["s1", "e3"] }, { chain: ["s2", "e1", "e2"] }],
            notCounted: [],
        });
    });

    it("ends the attempt's wait for an extra", () => {
        const attempts = [standard(1, waiting), extra(1)];
        expect(arrangementUsingFor(attempts, "e1", 1)).toEqual({
            attempts: [{ chain: ["s1", "e1"] }],
            notCounted: [],
        });
    });
});

describe("reorder rows", () => {
    const rows = reorderRowsOf(nested);

    it("lists every chain in order, then the line, then the rest", () => {
        expect(rows).toEqual(["s1", "s2", "e1", "e2", NOT_COUNTED_LINE, "e3"]);
        expect(arrangementFromRows(nested, rows)).toEqual(
            arrangementOf(nested)
        );
    });

    it("moves an attempt together with its extras", () => {
        expect(moveReorderRow(nested, rows, "s2", "s1")).toEqual([
            "s2",
            "e1",
            "e2",
            "s1",
            NOT_COUNTED_LINE,
            "e3",
        ]);
        expect(stepReorderRow(nested, rows, "s1", 1)).toEqual([
            "s2",
            "e1",
            "e2",
            "s1",
            NOT_COUNTED_LINE,
            "e3",
        ]);
    });

    it("makes an extra moved above its attempt redo the previous attempt", () => {
        const moved = stepReorderRow(nested, rows, "e1", -1);
        expect(arrangementFromRows(nested, moved)).toEqual({
            attempts: [{ chain: ["s1", "e1"] }, { chain: ["s2", "e2"] }],
            notCounted: ["e3"],
        });
    });

    it("puts an extra dropped on an attempt into it, as its latest redo", () => {
        const moved = moveReorderRow(nested, rows, "e3", "s1");
        expect(moved[0]).toBe("s1");
        expect(arrangementFromRows(nested, moved)).toEqual({
            attempts: [{ chain: ["s1", "e3"] }, { chain: ["s2", "e1", "e2"] }],
            notCounted: [],
        });
        // From another attempt too, and a second drop changes nothing
        const fromAttempt2 = moveReorderRow(nested, rows, "e1", "s1");
        expect(arrangementFromRows(nested, fromAttempt2).attempts).toEqual([
            { chain: ["s1", "e1"] },
            { chain: ["s2", "e2"] },
        ]);
        expect(moveReorderRow(nested, moved, "e3", "s1")).toEqual(moved);
    });

    it("places an extra dropped on another extra at that extra's place", () => {
        const moved = moveReorderRow(nested, rows, "e3", "e1");
        expect(arrangementFromRows(nested, moved).attempts).toEqual([
            { chain: ["s1"] },
            { chain: ["s2", "e3", "e1", "e2"] },
        ]);
    });

    it("counts an extra moved below the line for no attempt", () => {
        const moved = moveReorderRow(nested, rows, "e2", "e3");
        expect(arrangementFromRows(nested, moved)).toEqual({
            attempts: [{ chain: ["s1"] }, { chain: ["s2", "e1"] }],
            notCounted: ["e3", "e2"],
        });
    });

    it("swaps two extras of one attempt, changing which one counts", () => {
        const moved = stepReorderRow(nested, rows, "e2", -1);
        expect(
            describeArrangementChanges(
                nested,
                arrangementFromRows(nested, moved),
                2
            )
        ).toEqual(["Attempt 2: 22.00 → 21.00"]);
    });
});
