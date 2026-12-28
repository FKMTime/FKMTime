import { describe, expect, it, vi } from "vitest";

import {
    downloadH2hCsv,
    H2hBracket,
    H2hEntrant,
    H2hPlanRow,
    planRowChanges,
    rankH2hResults,
    sideLabel,
    updateSeeds,
    validateSetsToWin,
} from "@/lib/h2h";
import { Attempt, Result } from "@/lib/interfaces";

describe("validateSetsToWin", () => {
    it("accepts a final to more sets than the third-place match", () => {
        expect(
            validateSetsToWin(8, {
                QUARTERFINAL: 1,
                SEMIFINAL: 1,
                THIRD_PLACE: 1,
                FINAL: 2,
            })
        ).toEqual([]);
    });

    it("refuses a final to fewer sets than the third-place match", () => {
        expect(
            validateSetsToWin(4, { SEMIFINAL: 1, THIRD_PLACE: 2, FINAL: 1 })
        ).toEqual([
            "Sets to win in the Final can't be lower than in the Third-place match",
        ]);
    });

    it("refuses a stage without a value, or above 3", () => {
        expect(validateSetsToWin(4, { SEMIFINAL: 4, THIRD_PLACE: 1 })).toEqual([
            "Sets to win in the Semifinal must be between 1 and 3",
            "Sets to win in the Final must be between 1 and 3",
        ]);
    });
});

const row = (id: string, scrambleSetId: string | null): H2hPlanRow => ({
    id,
    matchId: `match-${id}`,
    matchNumber: 1,
    matchLabel: "Semifinal 1",
    setNumber: 1,
    scrambleSetId,
    locked: false,
});

describe("planRowChanges", () => {
    const rows = [row("r1", "A"), row("r2", "B"), row("r3", null)];

    it("swaps two rows when a row takes a set another row has", () => {
        expect(planRowChanges(rows, "r1", "B")).toEqual([
            { id: "r1", scrambleSetId: "B" },
            { id: "r2", scrambleSetId: "A" },
        ]);
    });

    it("moves a free set into a row", () => {
        expect(planRowChanges(rows, "r3", "C")).toEqual([
            { id: "r3", scrambleSetId: "C" },
        ]);
    });

    it("empties a row", () => {
        expect(planRowChanges(rows, "r2", null)).toEqual([
            { id: "r2", scrambleSetId: null },
        ]);
    });

    it("changes nothing when the row already has the set", () => {
        expect(planRowChanges(rows, "r1", "A")).toEqual([]);
    });
});

describe("sideLabel", () => {
    const bracket = {
        entrants: [
            {
                id: "e1",
                seed: 1,
                seedTieBroken: false,
                withdrawnAt: null,
                person: {
                    id: "p1",
                    name: "Ada Example",
                    wcaId: null,
                    registrantId: 1,
                    countryIso2: null,
                },
            },
        ],
        matches: [{ matchNumber: 2, label: "Quarterfinal 2" }],
    } as unknown as H2hBracket;

    it("names the competitor in a known side", () => {
        expect(sideLabel({ entrantId: "e1", source: null }, bracket)).toBe(
            "Ada Example"
        );
    });

    it("says where an unknown side comes from", () => {
        expect(
            sideLabel(
                {
                    entrantId: null,
                    source: { matchNumber: 2, outcome: "WINNER" },
                },
                bracket
            )
        ).toBe("Winner of Quarterfinal 2");
    });
});

describe("updateSeeds without a connection", () => {
    it("says the server can't be reached instead of throwing", async () => {
        const fetch = vi
            .spyOn(globalThis, "fetch")
            .mockRejectedValue(new TypeError("Failed to fetch"));
        try {
            await expect(updateSeeds("333oh-r2", [])).resolves.toEqual({
                ok: false,
                message:
                    "Couldn't reach FKMTime. Check the connection and try again.",
            });
        } finally {
            fetch.mockRestore();
        }
    });
});

describe("rankH2hResults", () => {
    const result = (personId: string, name: string, values: number[]) =>
        ({
            id: `result-${personId}`,
            person: { id: personId, name },
            attempts: values.map((value, i) => ({
                id: `${personId}-${i}`,
                attemptNumber: i + 1,
                type: "STANDARD_ATTEMPT",
                status: "STANDARD",
                value,
                penalty: 0,
                replacedBy: null,
            })) as unknown as Attempt[],
        }) as unknown as Result;
    const entrant = (
        personId: string,
        position: number | null,
        stageReached: H2hEntrant["stageReached"]
    ) => ({ person: { id: personId }, position, stageReached }) as H2hEntrant;

    it("orders by the bracket's positions, then the rest by best single", () => {
        // Invented competitors
        const rows = rankH2hResults(
            [
                result("slow", "Eve Still", [1200]),
                result("third", "Fay Third", [1300]),
                result("first", "Gus First", [1100, 1000]),
                result("still-in", "Hal Quick", [1500, 900]),
            ],
            [
                entrant("first", 1, "FINAL"),
                entrant("third", 3, "THIRD_PLACE"),
                entrant("still-in", null, "SEMIFINAL"),
                entrant("slow", null, "SEMIFINAL"),
            ]
        );

        expect(
            rows.map((ranked) => [
                ranked.result.person.name,
                ranked.position,
                ranked.stageReached,
                ranked.average,
            ])
        ).toEqual([
            ["Gus First", 1, "FINAL", null],
            ["Fay Third", 3, "THIRD_PLACE", null],
            ["Hal Quick", null, "SEMIFINAL", null],
            ["Eve Still", null, "SEMIFINAL", null],
        ]);
    });
});

describe("downloadH2hCsv", () => {
    const answer = (status: number, body: BodyInit, headers = {}) =>
        vi
            .spyOn(globalThis, "fetch")
            .mockResolvedValue(new Response(body, { status, headers }));

    it("sends the password and saves the file under the backend's name", async () => {
        const fetch = answer(200, "round_id\n", {
            "Content-Disposition":
                'attachment; filename="ExampleOpen2026-333oh-r2-h2h.csv"',
        });
        const createObjectURL = vi.fn(() => "blob:csv");
        const revokeObjectURL = vi.fn();
        vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
        const click = vi
            .spyOn(HTMLAnchorElement.prototype, "click")
            .mockImplementation(function (this: HTMLAnchorElement) {
                expect(this.download).toBe("ExampleOpen2026-333oh-r2-h2h.csv");
                expect(this.href).toBe("blob:csv");
            });
        try {
            await expect(downloadH2hCsv("333oh-r2", "secret")).resolves.toEqual(
                { ok: true }
            );
            const [url, init] = fetch.mock.calls[0];
            expect(String(url)).toMatch(/\/h2h\/333oh-r2\/export$/);
            expect(init?.method).toBe("POST");
            expect(JSON.parse(String(init?.body))).toEqual({
                password: "secret",
            });
            expect(click).toHaveBeenCalledOnce();
            expect(revokeObjectURL).toHaveBeenCalledWith("blob:csv");
        } finally {
            fetch.mockRestore();
            click.mockRestore();
            vi.unstubAllGlobals();
        }
    });

    it("says when the password is wrong", async () => {
        const fetch = answer(
            403,
            JSON.stringify({ statusCode: 403, message: "Invalid password" })
        );
        try {
            await expect(downloadH2hCsv("333oh-r2", "nope")).resolves.toEqual({
                ok: false,
                wrongPassword: true,
                message:
                    "Wrong password. Use the password of the scramble sets.",
            });
        } finally {
            fetch.mockRestore();
        }
    });

    it("passes on what blocks the export", async () => {
        const fetch = answer(
            409,
            JSON.stringify({
                statusCode: 409,
                message: "Fix these before downloading the results: …",
                blockers: ["Final isn't finished"],
            })
        );
        try {
            await expect(downloadH2hCsv("333oh-r2", "secret")).resolves.toEqual(
                {
                    ok: false,
                    blockers: ["Final isn't finished"],
                    message: "Fix these first, then download again.",
                }
            );
        } finally {
            fetch.mockRestore();
        }
    });
});
