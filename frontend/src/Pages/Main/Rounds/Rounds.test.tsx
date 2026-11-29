import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import Rounds from "./Rounds";

const fetchRounds = vi.hoisted(() => vi.fn());
const fetchNoShows = vi.hoisted(() => vi.fn());
const fetchBlockers = vi.hoisted(() => vi.fn());
const openRound = vi.hoisted(() => vi.fn());
const closeRound = vi.hoisted(() => vi.fn());
const removeNoShows = vi.hoisted(() => vi.fn());
const previewWithdrawal = vi.hoisted(() => vi.fn());
const withdrawFromRound = vi.hoisted(() => vi.fn());
const searchPersons = vi.hoisted(() => vi.fn());
const enabled = vi.hoisted(() => ({ value: true }));

vi.mock("@/lib/integratedLive", () => ({
    INTEGRATED_LIVE_REFRESH: 10_000,
    integratedLiveRoundsQuery: {
        key: "competition/integrated-live/rounds",
        fetch: fetchRounds,
    },
    integratedLiveNoShowsQuery: {
        key: "competition/integrated-live/rounds/no-shows",
        fetch: fetchNoShows,
    },
    integratedLiveBlockersQuery: (roundId: string) => ({
        key: `competition/integrated-live/rounds/${roundId}/blockers`,
        fetch: fetchBlockers,
    }),
    integratedLiveAddableQuery: (roundId: string) => ({
        key: `competition/integrated-live/rounds/${roundId}/addable`,
        fetch: vi.fn(),
    }),
    openIntegratedLiveRound: openRound,
    closeIntegratedLiveRound: closeRound,
    removeNoShows,
    previewWithdrawal,
    withdrawFromRound,
    invalidateIntegratedLiveRounds: vi.fn(),
}));
vi.mock("@/lib/persons", () => ({
    allPersonsQuery: { key: "person/all?", fetch: vi.fn(async () => []) },
    getAllPersons: searchPersons,
}));
vi.mock("@/hooks/useIntegratedLiveRound", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useIntegratedLiveEnabled: () => enabled.value,
}));
vi.mock("@/lib/activities", () => ({
    activityCodeToName: (id: string) => id,
}));
vi.mock("@/hooks/useToast", () => ({
    useToast: () => ({ toast: vi.fn() }),
}));
// Confirming straight away
vi.mock("@/hooks/useConfirm", () => ({
    useConfirm:
        () =>
        async ({ onConfirm }: { onConfirm: () => Promise<void> }) =>
            onConfirm(),
}));

const renderPage = () =>
    renderWithQueryClient(
        <MemoryRouter>
            <Rounds />
        </MemoryRouter>
    );

const card = async (roundId: string) =>
    (await screen.findByRole("heading", { name: roundId })).closest(
        "div.flex-col"
    ) as HTMLElement;

describe("Rounds", () => {
    beforeEach(() => {
        clearQueryCache();
        enabled.value = true;
        fetchRounds.mockReset();
        fetchNoShows.mockReset().mockResolvedValue([]);
        fetchBlockers.mockReset().mockResolvedValue([]);
        openRound.mockReset().mockResolvedValue({ ok: true, message: "" });
        closeRound.mockReset().mockResolvedValue({ ok: true, message: "" });
        removeNoShows.mockReset().mockResolvedValue({ ok: true, message: "" });
    });

    it("shows each round with how many results are entered", async () => {
        fetchRounds.mockResolvedValue([
            {
                roundId: "333-r1",
                state: "open",
                totalCompetitors: 40,
                completedCompetitors: 38,
                needsAttention: 2,
            },
            { roundId: "333-r2", state: "pending" },
        ]);
        renderPage();

        const first = await card("333-r1");
        expect(within(first).getByText("38 of 40")).toBeTruthy();
        expect(within(first).getByText("Open")).toBeTruthy();
        expect(
            within(first).getByText(/2 results need attention/)
        ).toBeTruthy();
        const second = await card("333-r2");
        expect(within(second).getByText("Not open yet")).toBeTruthy();
        expect(within(second).queryByRole("button", { name: /Open/ })).toBe(
            null
        );
    });

    it("opens a round that is ready", async () => {
        fetchRounds.mockResolvedValue([{ roundId: "333-r1", state: "ready" }]);
        renderPage();

        await userEvent.click(
            within(await card("333-r1")).getByRole("button", { name: "Open" })
        );

        expect(openRound).toHaveBeenCalledWith("333-r1");
    });

    it("closes an open round only while it has no results", async () => {
        fetchRounds.mockResolvedValue([
            {
                roundId: "333-r1",
                state: "open",
                totalCompetitors: 10,
                completedCompetitors: 0,
            },
            {
                roundId: "222-r1",
                state: "open",
                totalCompetitors: 10,
                completedCompetitors: 3,
            },
        ]);
        renderPage();

        expect(
            within(await card("222-r1")).queryByRole("button", {
                name: "Close",
            })
        ).toBe(null);
        await userEvent.click(
            within(await card("333-r1")).getByRole("button", { name: "Close" })
        );

        expect(closeRound).toHaveBeenCalledWith("333-r1");
    });

    it("removes the no-shows ticked, leaving out anyone unticked", async () => {
        fetchRounds.mockResolvedValue([
            {
                roundId: "333-r1",
                state: "open",
                totalCompetitors: 3,
                completedCompetitors: 1,
            },
        ]);
        fetchNoShows.mockResolvedValue([
            {
                roundId: "333-r1",
                competitors: [
                    {
                        personId: "a",
                        name: "Absent Example",
                        registrationId: 1,
                    },
                    { personId: "b", name: "Late Example", registrationId: 2 },
                ],
            },
        ]);
        renderPage();

        await userEvent.click(
            await screen.findByRole("button", { name: "Remove no-shows (2)" })
        );
        await userEvent.click(
            screen.getByRole("checkbox", { name: "Late Example" })
        );
        await userEvent.click(
            screen.getByRole("button", { name: /Remove from 333-r1/ })
        );

        expect(removeNoShows).toHaveBeenCalledWith("333-r1", [1]);
    });

    it("withdraws a competitor from a later round, the next in line advancing", async () => {
        fetchRounds.mockResolvedValue([
            {
                roundId: "333-r2",
                state: "open",
                totalCompetitors: 12,
                completedCompetitors: 0,
            },
        ]);
        searchPersons.mockResolvedValue([
            { id: "p2", name: "Leaving Example", registrantId: 2 },
        ]);
        previewWithdrawal.mockResolvedValue({
            ok: true,
            name: "Leaving Example",
            roundOpen: true,
            next: [{ registrationId: 7, name: "Next Example", personId: "p7" }],
        });
        withdrawFromRound.mockResolvedValue({
            ok: true,
            message: "Leaving Example withdrew",
        });
        renderPage();

        await userEvent.click(
            await screen.findByRole("button", { name: "Withdraw competitor" })
        );
        await userEvent.click(screen.getByRole("combobox"));
        await userEvent.type(
            screen.getByPlaceholderText("Search for a person..."),
            "Leav"
        );
        await userEvent.click(
            await screen.findByRole("option", { name: /Leaving Example/ })
        );
        await userEvent.click(screen.getByRole("button", { name: "Continue" }));
        await userEvent.click(
            await screen.findByRole("button", {
                name: "Withdraw, Next Example advances",
            })
        );

        expect(previewWithdrawal).toHaveBeenCalledWith("333-r2", "p2");
        expect(withdrawFromRound).toHaveBeenCalledWith("333-r2", "p2", [7]);
    });

    it("offers no withdrawal in a first round", async () => {
        fetchRounds.mockResolvedValue([
            {
                roundId: "333-r1",
                state: "open",
                totalCompetitors: 12,
                completedCompetitors: 3,
            },
        ]);
        renderPage();

        await card("333-r1");
        expect(
            screen.queryByRole("button", { name: "Withdraw competitor" })
        ).toBe(null);
    });

    it("explains the page when results don't go to WCA Integrated Live Results", () => {
        enabled.value = false;
        renderPage();

        expect(screen.getByText(/Rounds are listed here while/)).toBeTruthy();
        expect(fetchRounds).not.toHaveBeenCalled();
    });
});
