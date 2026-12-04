import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { StationInfo } from "@/lib/liveSolving";

import LiveSolvingBoard from "./LiveSolvingBoard";

const rooms = [
    { id: "main", name: "Main Room", currentGroupIds: [] },
    { id: "side", name: "Side Room", currentGroupIds: [] },
];

const station = (espId: number, roomId: string | null): StationInfo => ({
    espId,
    deviceName: `Station ${espId}`,
    roomId,
    personName: null,
    registrantId: null,
    groupId: null,
    time: null,
    inspection: null,
    timerRunning: null,
    inspectionRunning: null,
    cumulativeLimitCentiseconds: null,
    cumulativeRemainingCentiseconds: null,
    // Never heard from, so offline
    serverReceivedAt: 0,
    lastSolve: null,
});

const stations = [station(1, "main"), station(2, "side"), station(3, "side")];

describe("LiveSolvingBoard", () => {
    it("groups stations under their room", () => {
        render(<LiveSolvingBoard stations={stations} rooms={rooms} />);
        const side = screen.getByRole("region", { name: "Side Room" });
        expect(within(side).getByText("Station 2")).toBeTruthy();
        expect(within(side).getByText("Station 3")).toBeTruthy();
        expect(within(side).queryByText("Station 1")).toBeNull();
    });

    it("counts offline stations only when asked to", () => {
        const { rerender } = render(
            <LiveSolvingBoard stations={stations} rooms={rooms} />
        );
        expect(screen.queryByText(/offline/)).toBeNull();
        rerender(
            <LiveSolvingBoard
                stations={stations}
                rooms={rooms}
                showOfflineCount
            />
        );
        expect(screen.getByText(/3 offline/)).toBeTruthy();
    });

    it("filters to one room", async () => {
        render(
            <LiveSolvingBoard
                stations={stations}
                rooms={rooms}
                allRoomsLabel="All rooms"
            />
        );
        expect(screen.getByRole("radio", { name: "All rooms" })).toBeTruthy();
        await userEvent.click(screen.getByRole("radio", { name: "Main Room" }));
        expect(screen.queryByRole("region", { name: "Side Room" })).toBeNull();
        expect(screen.getByText("Station 1")).toBeTruthy();
    });

    it("shows each station's last entered solve", () => {
        render(
            <LiveSolvingBoard
                stations={[
                    {
                        ...station(1, "main"),
                        lastSolve: {
                            personName: "Ada Example",
                            value: 1234,
                            penalty: 2,
                            attemptNumber: 3,
                            isExtra: false,
                        },
                    },
                ]}
                rooms={rooms}
            />
        );
        const card = screen.getByRole("article", { name: /Station 1/ });
        expect(within(card).getByText("Ada Example")).toBeTruthy();
        expect(within(card).getByText("14.34")).toBeTruthy();
        expect(within(card).getByText("Solve 3")).toBeTruthy();
    });

    it("keeps a station red while its attempt waits for a delegate (SPEC-017)", () => {
        render(
            <MemoryRouter>
                <LiveSolvingBoard
                    stations={[
                        { ...station(1, "main"), serverReceivedAt: Date.now() },
                    ]}
                    rooms={rooms}
                    incidents={[
                        {
                            espId: 1,
                            deviceName: "Station 1",
                            attemptId: "attempt-1",
                            createdAt: new Date().toISOString(),
                        },
                    ]}
                />
            </MemoryRouter>
        );
        const card = screen.getByRole("article", {
            name: "Station 1: incident",
        });
        expect(card.className).toContain("incident-pulse");
        expect(
            within(card)
                .getByRole("link", { name: "Resolve" })
                .getAttribute("href")
        ).toBe("/incidents/attempt-1");
        expect(screen.getByText(/1 unresolved/)).toBeTruthy();
    });

    it("shows the competitor's solves and the average still possible (SPEC-017)", () => {
        render(
            <LiveSolvingBoard
                stations={[
                    {
                        ...station(1, "main"),
                        personName: "Mira Quellbrook",
                        serverReceivedAt: Date.now(),
                        time: 9000,
                        timerRunning: true,
                        round: {
                            eventId: "333",
                            format: "a",
                            attempts: [1210, 1030, 990, 1105],
                        },
                    },
                ]}
                rooms={rooms}
            />
        );
        const card = screen.getByRole("article", { name: /Station 1/ });
        const solves = within(card).getByRole("list", { name: "Solves" });
        expect(within(solves).getByText("9.90")).toBeTruthy();
        expect(within(solves).getByLabelText("Solve 5 not yet")).toBeTruthy();
        expect(within(card).getByText("BPA")).toBeTruthy();
        expect(within(card).getByText("10.42")).toBeTruthy();
        expect(within(card).getByText("11.15")).toBeTruthy();
    });

    it("tags solves and an average below the competitor's personal best PR (SPEC-017)", () => {
        render(
            <LiveSolvingBoard
                stations={[
                    {
                        ...station(1, "main"),
                        personName: "Mira Quellbrook",
                        serverReceivedAt: Date.now(),
                        round: {
                            eventId: "333",
                            format: "a",
                            attempts: [1210, 1030, 990, 1105],
                            personalBest: { single: 1050, average: 1100 },
                        },
                    },
                ]}
                rooms={rooms}
            />
        );
        const card = screen.getByRole("article", { name: /Station 1/ });
        const solves = within(card).getByRole("list", { name: "Solves" });
        // 10.30 beats 10.50, then 9.90 beats 10.30; 12.10 and 11.05 don't
        const tagged = within(solves)
            .getAllByText("PR")
            .map((tag) => tag.closest("li")?.textContent);
        expect(tagged).toEqual(["10.30PR", "9.90PR"]);
        // BPA 10.42 is on PR pace for an 11.00 average; WPA 11.15 isn't
        expect(within(card).getByTitle("On PR pace")).toBeTruthy();
    });

    it("projects a Mo3's mean after two solves", () => {
        render(
            <LiveSolvingBoard
                stations={[
                    {
                        ...station(1, "main"),
                        personName: "Mira Quellbrook",
                        serverReceivedAt: Date.now(),
                        round: {
                            eventId: "666",
                            format: "m",
                            attempts: [9020, 8840],
                        },
                    },
                ]}
                rooms={rooms}
            />
        );
        const card = screen.getByRole("article", { name: /Station 1/ });
        expect(within(card).getByText("Projected mean")).toBeTruthy();
        expect(within(card).getByText("1:29.30")).toBeTruthy();
    });
});
