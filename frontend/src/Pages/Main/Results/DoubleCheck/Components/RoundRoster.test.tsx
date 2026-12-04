import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import RoundRoster from "./RoundRoster";

const fetchRoster = vi.hoisted(() => vi.fn());

vi.mock("@/lib/integratedLive", async (importActual) => ({
    ...(await importActual<typeof import("@/lib/integratedLive")>()),
    integratedLiveRosterQuery: (roundId: string) => ({
        key: `competition/integrated-live/rounds/${roundId}/roster`,
        fetch: fetchRoster,
    }),
    invalidateIntegratedLiveRounds: vi.fn(),
}));
vi.mock("@/hooks/useIntegratedLiveRound", () => ({
    useIntegratedLiveEnabled: () => true,
    useIntegratedLiveRounds: () => [{ roundId: "333-r1", state: "open" }],
}));
vi.mock("@/Components/IntegratedLive/QuitCompetitorsModal", () => ({
    default: ({
        isOpen,
        initialIds,
    }: {
        isOpen: boolean;
        initialIds: number[];
    }) => (isOpen ? <p>Quitting {initialIds.join(", ")}</p> : null),
}));
vi.mock("@/lib/activities", () => ({
    activityCodeToName: (id: string) => id,
}));

const entry = (
    registrantId: number,
    name: string,
    more: Partial<{
        inRound: boolean;
        attempts: number;
        doubleChecked: boolean;
    }> = {}
) => ({
    personId: `p-${registrantId}`,
    registrantId,
    name,
    inRound: true,
    attempts: 0,
    wcaAttempts: 0,
    doubleChecked: false,
    ...more,
});

describe("RoundRoster", () => {
    beforeEach(() => {
        clearQueryCache();
        fetchRoster.mockResolvedValue([
            entry(1, "Ada Example", { attempts: 5, doubleChecked: true }),
            entry(2, "Bea Example", { attempts: 3 }),
            entry(3, "Cid Example"),
            entry(4, "Dan Example"),
            entry(5, "Eve Example", { inRound: false }),
        ]);
    });

    it("shows who is left to check, who has no attempts, and who was quit", async () => {
        renderWithQueryClient(<RoundRoster roundId="333-r1" />);

        expect(
            await screen.findByText(
                /1 double-checked · 1 not double-checked · 2 without attempts · 1 quit/
            )
        ).toBeTruthy();
        expect(screen.getByText("2 Bea Example")).toBeTruthy();
        expect(screen.getByText("5 Eve Example")).toBeTruthy();
    });

    it("opens the quit list with everyone without attempts on it", async () => {
        renderWithQueryClient(<RoundRoster roundId="333-r1" />);

        await userEvent.click(
            await screen.findByRole("button", { name: "Quit competitors" })
        );

        expect(screen.getByText("Quitting 3, 4")).toBeTruthy();
    });
});
