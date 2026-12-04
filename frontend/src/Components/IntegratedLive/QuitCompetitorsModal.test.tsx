import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import QuitCompetitorsModal from "./QuitCompetitorsModal";

const fetchRounds = vi.hoisted(() => vi.fn());
const fetchRoster = vi.hoisted(() => vi.fn());
const quit = vi.hoisted(() => vi.fn());
const preview = vi.hoisted(() => vi.fn());
const withdraw = vi.hoisted(() => vi.fn());
const openRound = vi.hoisted(() => vi.fn());

vi.mock("@/lib/integratedLive", async (importActual) => ({
    ...(await importActual<typeof import("@/lib/integratedLive")>()),
    integratedLiveRoundsQuery: {
        key: "competition/integrated-live/rounds",
        fetch: fetchRounds,
    },
    integratedLiveRosterQuery: (roundId: string) => ({
        key: `competition/integrated-live/rounds/${roundId}/roster`,
        fetch: fetchRoster,
    }),
    quitIntegratedLiveCompetitors: quit,
    previewWithdrawal: preview,
    withdrawFromRound: withdraw,
    openIntegratedLiveRound: openRound,
    invalidateIntegratedLiveRounds: vi.fn(),
}));
vi.mock("@/lib/activities", () => ({
    activityCodeToName: (id: string) => id,
}));
vi.mock("./GroupPlacement", () => ({
    default: ({ name }: { name: string }) => <p>Place {name}</p>,
}));

const entry = (
    registrantId: number,
    name: string,
    more: Partial<{ inRound: boolean; attempts: number }> = {}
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

const renderModal = (
    roundId: string,
    initialIds: number[] = [],
    onClose = vi.fn()
) =>
    renderWithQueryClient(
        <QuitCompetitorsModal
            isOpen
            onClose={onClose}
            roundId={roundId}
            initialIds={initialIds}
        />
    );

const field = () =>
    screen.findByRole("combobox", { name: "Competitor ID or name" });

describe("QuitCompetitorsModal", () => {
    beforeEach(() => {
        clearQueryCache();
        for (const mock of [quit, preview, withdraw, openRound]) {
            mock.mockReset();
        }
        fetchRounds.mockResolvedValue([
            { roundId: "333-r1", state: "open" },
            { roundId: "333-r2", state: "open" },
            { roundId: "222-r1", state: "ready" },
        ]);
        fetchRoster.mockResolvedValue([
            entry(12, "Ada Example"),
            entry(15, "Bea Example"),
            entry(40, "Cid Example", { attempts: 2 }),
            entry(41, "Dan Example", { inRound: false }),
        ]);
    });

    it("quits everyone picked from a first round in one go", async () => {
        quit.mockResolvedValue({ ok: true, message: "2 quit", refused: [] });
        const onClose = vi.fn();
        renderModal("333-r1", [], onClose);

        await userEvent.type(await field(), "12{Enter}15{Enter}");
        await userEvent.click(
            screen.getByRole("button", { name: "Quit 2 competitors" })
        );

        expect(quit).toHaveBeenCalledWith("333-r1", [12, 15]);
        expect(onClose).toHaveBeenCalled();
    });

    it("can't quit someone with attempts or already out, even when opened with them", async () => {
        renderModal("333-r1", [40, 41]);

        expect(await screen.findByText("Has attempts")).toBeTruthy();
        expect(screen.getByText("Already quit")).toBeTruthy();
        expect(
            (
                screen.getByRole("button", {
                    name: "Quit 2 competitors",
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
    });

    it("offers the next in line when one competitor quits a later round", async () => {
        preview.mockResolvedValue({
            ok: true,
            roundOpen: true,
            name: "Ada Example",
            next: [
                { registrationId: 301, name: "Jan Example", personId: "p-j" },
            ],
        });
        withdraw.mockResolvedValue({
            ok: true,
            message: "Ada Example quit",
            replacements: [
                {
                    personId: "p-j",
                    name: "Jan Example",
                    suggestedGroupId: "333-r2-g1",
                },
            ],
        });
        renderModal("333-r2", [12]);

        await userEvent.click(
            await screen.findByRole("button", {
                name: "Quit, Jan Example advances",
            })
        );

        expect(withdraw).toHaveBeenCalledWith("333-r2", "p-12", [301]);
        expect(await screen.findByText("Place Jan Example")).toBeTruthy();
    });

    it("quits several from a later round with nobody moving up", async () => {
        quit.mockResolvedValue({ ok: true, message: "2 quit", refused: [] });
        renderModal("333-r2", [12, 15]);

        expect(
            await screen.findByText(/To let the next in line advance/)
        ).toBeTruthy();
        await userEvent.click(
            screen.getByRole("button", { name: "Quit 2 competitors" })
        );

        expect(preview).not.toHaveBeenCalled();
        expect(quit).toHaveBeenCalledWith("333-r2", [12, 15]);
    });

    it("offers to open a round that isn't open yet", async () => {
        openRound.mockResolvedValue({ ok: true, message: "" });
        renderModal("222-r1");

        await userEvent.click(
            await screen.findByRole("button", { name: "Open 222-r1 first" })
        );

        expect(openRound).toHaveBeenCalledWith("222-r1");
    });
});
