import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Competition as WCIF } from "wcif-helpers";

import { Attempt, AttemptStatus, AttemptType, Result } from "@/lib/interfaces";
import { createRecordLookup, PublicRecords } from "@/lib/liveRecords";

import TvResultsSlide from "./TvResultsSlide";

const wcif = {
    events: [
        {
            id: "333",
            rounds: [
                { id: "333-r1", format: "a" },
                {
                    id: "333-r2",
                    format: "a",
                    participationRuleset: {
                        participationSource: {
                            type: "round",
                            roundId: "333-r1",
                            resultCondition: {
                                type: "ranking",
                                scope: "average",
                                value: 2,
                            },
                        },
                    },
                },
            ],
        },
    ],
} as unknown as WCIF;

const result = (i: number, base: number, solves = 5): Result =>
    ({
        id: `r${i}`,
        person: { name: `Person ${i}`, countryIso2: "PL" },
        attempts: Array.from(
            { length: solves },
            (_, k) =>
                ({
                    id: `a${i}-${k}`,
                    attemptNumber: k + 1,
                    value: base + k * 10,
                    penalty: 0,
                    replacedBy: null,
                    status: AttemptStatus.STANDARD,
                    type: AttemptType.STANDARD_ATTEMPT,
                }) as Attempt
        ),
    }) as unknown as Result;

const bodyRows = () => screen.getAllByRole("row").slice(1);

describe("TvResultsSlide", () => {
    beforeEach(() => {
        localStorage.setItem(
            "fkmtime-events",
            JSON.stringify([
                { id: "333", name: "3x3x3 Cube", shortName: "3x3" },
            ])
        );
    });
    afterEach(() => vi.useRealTimers());

    it("pages through a long ranking, 13 rows at a time", () => {
        vi.useFakeTimers();
        const results = Array.from({ length: 15 }, (_, i) =>
            result(i, 2000 - i * 100)
        );
        render(
            <TvResultsSlide
                wcif={wcif}
                roundId="333-r1"
                results={results}
                pageMs={10_000}
            />
        );
        expect(bodyRows()).toHaveLength(13);
        expect(bodyRows()[0].textContent).toContain("Person 14");
        expect(screen.getByLabelText("Page 1 of 2")).not.toBeNull();
        act(() => vi.advanceTimersByTime(10_000));
        expect(bodyRows()).toHaveLength(2);
        expect(screen.getByLabelText("Page 2 of 2")).not.toBeNull();
    });

    it("keeps to the first page with Top only", () => {
        vi.useFakeTimers();
        const results = Array.from({ length: 15 }, (_, i) =>
            result(i, 2000 - i * 100)
        );
        render(
            <TvResultsSlide
                wcif={wcif}
                roundId="333-r1"
                results={results}
                topOnly
                pageMs={10_000}
            />
        );
        act(() => vi.advanceTimersByTime(30_000));
        expect(bodyRows()[0].textContent).toContain("Person 14");
        expect(screen.queryByLabelText(/^Page/)).toBeNull();
    });

    it("brackets the dropped solves and marks who advances", () => {
        render(
            <TvResultsSlide
                wcif={wcif}
                roundId="333-r1"
                results={[result(1, 1000), result(2, 1100), result(3, 1200)]}
            />
        );
        const [first, , third] = bodyRows();
        expect(first.textContent).toContain("(10.00)");
        expect(first.textContent).toContain("(10.40)");
        expect(first.textContent).toContain("10.20");
        expect(first.querySelector(".bg-success")).not.toBeNull();
        expect(third.querySelector(".bg-success")).toBeNull();
    });

    it("shows the forecast for an average still running", () => {
        render(
            <TvResultsSlide
                wcif={wcif}
                roundId="333-r1"
                results={[result(1, 1000, 3), result(2, 1000, 4)]}
            />
        );
        const text = bodyRows()
            .map((r) => r.textContent)
            .join("|");
        expect(text).toContain("~10.10");
        expect(text).toContain("10.10–10.20");
        expect(screen.getByText(/projected average/)).not.toBeNull();
    });

    it("tags a record on the average", () => {
        const records: PublicRecords = {
            fetchedAt: null,
            continents: {},
            records: [
                {
                    eventId: "333",
                    type: "average",
                    scope: "country",
                    regionId: "PL",
                    value: 1050,
                    setHere: false,
                },
            ],
        };
        render(
            <TvResultsSlide
                wcif={wcif}
                roundId="333-r1"
                results={[result(1, 1000)]}
                recordFor={createRecordLookup(records)}
            />
        );
        expect(screen.getByText("NR")).not.toBeNull();
    });

    it("lights up the attempt just entered", () => {
        render(
            <TvResultsSlide
                wcif={wcif}
                roundId="333-r1"
                results={[result(1, 1000, 3)]}
                entered={{ resultId: "r1", attemptNumber: 3 }}
            />
        );
        const lit = document.querySelectorAll("[data-entered]");
        expect(lit).toHaveLength(1);
        expect(lit[0].textContent).toBe("10.20");
    });

    it("stays blank while the round's results load", () => {
        render(<TvResultsSlide wcif={wcif} roundId="333-r1" results={null} />);
        expect(screen.queryByText("No results yet")).toBeNull();
        expect(screen.queryByRole("table")).toBeNull();
    });
});
