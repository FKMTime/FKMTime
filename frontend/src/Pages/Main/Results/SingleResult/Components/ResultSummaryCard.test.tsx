import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
    Attempt,
    AttemptStatus,
    AttemptType,
    Competition,
    Result,
} from "@/lib/interfaces";

import ResultSummaryCard from "./ResultSummaryCard";

const attempt = (n: number, value: number): Attempt =>
    ({
        id: `a${n}`,
        attemptNumber: n,
        value,
        penalty: 0,
        replacedBy: null,
        status: AttemptStatus.STANDARD,
        type: AttemptType.STANDARD_ATTEMPT,
    }) as Attempt;

const competition = {
    wcif: {
        events: [
            {
                id: "333",
                rounds: [
                    {
                        id: "333-r1",
                        format: "a",
                        cutoff: { numberOfAttempts: 2, resultValue: 3000 },
                        timeLimit: null,
                        results: [],
                    },
                ],
            },
        ],
    },
} as unknown as Competition;

const renderCard = (attempts: Attempt[], maxAttempts = 5) =>
    render(
        <ResultSummaryCard
            competition={competition}
            result={
                {
                    id: "res1",
                    eventId: "333",
                    roundId: "333-r1",
                    attempts,
                    isDoubleChecked: false,
                } as unknown as Result
            }
            submittedAttempts={attempts}
            maxAttempts={maxAttempts}
            limit={{ centiseconds: 60000, cumulativeRoundIds: [] }}
            remainingAndUsedCumulativeLimit={null}
        />
    );

describe("ResultSummaryCard", () => {
    it("shows the round's time limit and cutoff", () => {
        renderCard([attempt(1, 1000)]);
        expect(screen.getByText("10:00.00")).toBeTruthy();
        expect(screen.getByText("30.00 in 2")).toBeTruthy();
    });

    it("shows the best, and no average until every attempt is in", () => {
        renderCard([attempt(1, 1000), attempt(2, 900)]);
        expect(screen.getByText("Average").nextSibling?.textContent).toBe("—");
        expect(screen.getByText("Best").nextSibling?.textContent).toBe("9.00");
    });

    it("calls the average of three a mean", () => {
        renderCard([attempt(1, 1000), attempt(2, 1100), attempt(3, 1200)], 3);
        expect(screen.getByText("Mean").nextSibling?.textContent).toBe("11.00");
    });
});
