import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { competitionAtom } from "@/lib/atoms";
import { Competition } from "@/lib/interfaces";
import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import Rounds from "./Rounds";

const fetchRounds = vi.hoisted(() => vi.fn());
const fetchNoShows = vi.hoisted(() => vi.fn());
const fetchBlockers = vi.hoisted(() => vi.fn());
const openRound = vi.hoisted(() => vi.fn());
const closeRound = vi.hoisted(() => vi.fn());
const fetchRoster = vi.hoisted(() => vi.fn());
const quitCompetitors = vi.hoisted(() => vi.fn());
const previewWithdrawal = vi.hoisted(() => vi.fn());
const withdrawFromRound = vi.hoisted(() => vi.fn());
const searchPersons = vi.hoisted(() => vi.fn());
const enabled = vi.hoisted(() => ({ value: true }));

vi.mock("@/lib/integratedLive", async (importActual) => ({
    ...(await importActual<typeof import("@/lib/integratedLive")>()),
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
    integratedLiveRosterQuery: (roundId: string) => ({
        key: `competition/integrated-live/rounds/${roundId}/roster`,
        fetch: fetchRoster,
    }),
    openIntegratedLiveRound: openRound,
    closeIntegratedLiveRound: closeRound,
    quitIntegratedLiveCompetitors: quitCompetitors,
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

const rosterEntry = (registrantId: number, name: string) => ({
    personId: `p-${registrantId}`,
    registrantId,
    name,
    inRound: true,
    attempts: 0,
    wcaAttempts: 0,
    doubleChecked: false,
});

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
        fetchRoster.mockReset().mockResolvedValue([]);
        quitCompetitors
            .mockReset()
            .mockResolvedValue({ ok: true, message: "", refused: [] });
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

    it("quits the no-shows, leaving out anyone taken off the list", async () => {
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
                        registrationId: 201,
                        registrantId: 1,
                    },
                    {
                        personId: "b",
                        name: "Late Example",
                        registrationId: 202,
                        registrantId: 2,
                    },
                ],
            },
        ]);
        fetchRoster.mockResolvedValue([
            rosterEntry(1, "Absent Example"),
            rosterEntry(2, "Late Example"),
        ]);
        renderPage();

        await userEvent.click(
            await screen.findByRole("button", { name: "Quit no-shows (2)" })
        );
        const picked = await screen.findByRole("list", {
            name: "Picked competitors",
        });
        expect(within(picked).getByText("Late Example")).toBeTruthy();
        // Late Example may compete after all: off the list again
        await userEvent.type(
            screen.getByRole("combobox", { name: "Competitor ID or name" }),
            "{Backspace}"
        );
        await userEvent.click(screen.getByRole("button", { name: "Quit" }));

        expect(quitCompetitors).toHaveBeenCalledWith("333-r1", [1]);
    });

    it("quits one competitor from a later round, the next in line advancing", async () => {
        fetchRounds.mockResolvedValue([
            {
                roundId: "333-r2",
                state: "open",
                totalCompetitors: 12,
                completedCompetitors: 0,
            },
        ]);
        fetchRoster.mockResolvedValue([rosterEntry(2, "Leaving Example")]);
        previewWithdrawal.mockResolvedValue({
            ok: true,
            name: "Leaving Example",
            roundOpen: true,
            next: [{ registrationId: 7, name: "Next Example", personId: "p7" }],
        });
        withdrawFromRound.mockResolvedValue({
            ok: true,
            message: "Leaving Example quit",
        });
        renderPage();

        await userEvent.click(
            await screen.findByRole("button", { name: "Quit competitors" })
        );
        await userEvent.type(
            await screen.findByRole("combobox", {
                name: "Competitor ID or name",
            }),
            "2{Enter}"
        );
        await userEvent.click(
            await screen.findByRole("button", {
                name: "Quit, Next Example advances",
            })
        );

        expect(previewWithdrawal).toHaveBeenCalledWith("333-r2", "p-2");
        expect(withdrawFromRound).toHaveBeenCalledWith("333-r2", "p-2", [7]);
    });

    it("lets competitors quit a first round", async () => {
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
            screen.getByRole("button", { name: "Quit competitors" })
        ).toBeTruthy();
    });

    it("explains the page when results don't go to WCA Integrated Live Results", () => {
        enabled.value = false;
        renderPage();

        expect(screen.getByText(/Rounds are listed here while/)).toBeTruthy();
        expect(fetchRounds).not.toHaveBeenCalled();
    });

    it.each([
        ["NOT_CONNECTED", "Connect in settings"],
        ["BROKEN", "Reconnect in settings"],
    ] as const)(
        "links to settings when the WCA connection is %s",
        (integratedLiveConnection, link) => {
            enabled.value = false;
            const store = createStore();
            store.set(competitionAtom, {
                officialResultsDestination: "WCA_INTEGRATED_LIVE",
                integratedLiveConnection,
            } as Competition);
            renderWithQueryClient(
                <Provider store={store}>
                    <MemoryRouter>
                        <Rounds />
                    </MemoryRouter>
                </Provider>
            );

            expect(
                screen.getByRole("link", { name: link }).getAttribute("href")
            ).toBe("/competition");
            expect(screen.queryByText(/while results go to/)).toBeNull();
        }
    );
});
