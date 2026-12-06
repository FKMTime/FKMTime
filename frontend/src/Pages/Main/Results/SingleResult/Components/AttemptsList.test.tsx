import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { arrangeAttempts } from "@/lib/attempt";
import {
    Attempt,
    AttemptStatus,
    AttemptType,
    Competition,
    Result,
} from "@/lib/interfaces";
import { ConfirmProvider } from "@/providers/ConfirmProvider";

import AttemptsList from "./AttemptsList";

vi.mock("@/lib/attempt", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/attempt")>()),
    arrangeAttempts: vi.fn(),
}));
vi.mock("@/hooks/useIntegratedLiveRound", () => ({
    useIntegratedLiveRound: () => ({ byResultId: new Map() }),
}));
vi.mock("@/hooks/useLiveQuery", () => ({
    useLiveQuery: () => ({ data: undefined }),
}));
vi.mock("@/hooks/useDelegateAccess", () => ({
    useDelegateAccess: () => ({ isDelegate: true, can: () => true }),
}));
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: vi.fn() }),
}));

const attempt = (
    id: string,
    type: AttemptType,
    attemptNumber: number,
    value: number,
    more: Partial<Attempt> = {}
) =>
    ({
        id,
        type,
        attemptNumber,
        value,
        penalty: 0,
        replacedBy: null,
        status: AttemptStatus.STANDARD,
        ...more,
    }) as unknown as Attempt;

// Attempt 2 was redone by extra 1; attempt 3 isn't done yet
const attempts = [
    attempt("s1", AttemptType.STANDARD_ATTEMPT, 1, 1100),
    attempt("s2", AttemptType.STANDARD_ATTEMPT, 2, 1200, {
        replacedBy: 1,
        status: AttemptStatus.EXTRA_GIVEN,
    }),
    attempt("e1", AttemptType.EXTRA_ATTEMPT, 1, 2100),
];

const result = {
    id: "res1",
    eventId: "333",
    roundId: "333-r1",
    person: { id: "p1", name: "Ada Example", registrantId: 7 },
    attempts,
    removedAt: null,
} as unknown as Result;

const competition = {
    wcif: { events: [] },
} as unknown as Competition;

const renderList = (
    canArrange = true,
    fetchData = vi.fn(),
    shown: Result = result
) =>
    render(
        <MemoryRouter>
            <ConfirmProvider>
                <AttemptsList
                    result={shown}
                    competition={competition}
                    maxAttempts={3}
                    platform="WCA Live"
                    canArrange={canArrange}
                    fetchData={fetchData}
                />
            </ConfirmProvider>
        </MemoryRouter>
    );

const firstCells = () =>
    within(screen.getByRole("region", { name: "Attempts" }))
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0].textContent);

describe("AttemptsList", () => {
    beforeEach(() => vi.mocked(arrangeAttempts).mockReset());

    it("nests an extra under the attempt it redid, then the attempts still to do", () => {
        renderList();
        expect(firstCells()).toEqual(["1", "2", "E1", "3"]);
    });

    it("counts the redone attempt's time again with Use this", async () => {
        vi.mocked(arrangeAttempts).mockResolvedValue({ status: 200 });
        const fetchData = vi.fn();
        renderList(true, fetchData);
        // On the right of its row, where +2 and DNF would be
        await userEvent.click(
            screen.getByRole("button", { name: "Use 12.00 for attempt 2" })
        );
        expect(arrangeAttempts).toHaveBeenCalledWith({
            resultId: "res1",
            attempts: [{ chain: ["s1"] }, { chain: ["s2"] }],
            notCounted: ["e1"],
        });
        await waitFor(() => expect(fetchData).toHaveBeenCalled());
    });

    it("offers neither Use this nor Reorder to someone who can't rearrange", () => {
        renderList(false);
        expect(screen.queryAllByRole("button", { name: /^Use / })).toEqual([]);
        expect(screen.queryByRole("button", { name: "Reorder" })).toBeNull();
    });

    it("switches to the reorder view and back", async () => {
        renderList();
        await userEvent.click(screen.getByRole("button", { name: "Reorder" }));
        expect(
            screen.getByRole("region", { name: "Reorder attempts" })
        ).toBeTruthy();
        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(screen.getByRole("region", { name: "Attempts" })).toBeTruthy();
        expect(arrangeAttempts).not.toHaveBeenCalled();
    });

    it("counts an extra that counts nowhere for an attempt picked from a menu", async () => {
        vi.mocked(arrangeAttempts).mockResolvedValue({ status: 200 });
        const fetchData = vi.fn();
        // Extra 2 was done, but redoes nothing
        const withSpare = {
            ...result,
            attempts: [
                ...attempts,
                attempt("e2", AttemptType.EXTRA_ATTEMPT, 2, 2200),
            ],
        } as Result;
        renderList(true, fetchData, withSpare);

        await userEvent.click(
            screen.getByRole("button", { name: "Use extra 2 for an attempt" })
        );
        // Each attempt says what the extra would replace
        await userEvent.click(
            screen.getByRole("menuitem", {
                name: "Attempt 1 instead of 11.00",
            })
        );

        expect(arrangeAttempts).toHaveBeenCalledWith({
            resultId: "res1",
            attempts: [{ chain: ["s1", "e2"] }, { chain: ["s2", "e1"] }],
            notCounted: [],
        });
        await waitFor(() => expect(fetchData).toHaveBeenCalled());
    });
});
