import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRecordLookup, PublicRecords } from "@/lib/liveRecords";
import { StationInfo } from "@/lib/liveSolving";

import TvLiveSlide from "./TvLiveSlide";

const NOW = new Date("2026-03-14T10:00:00Z").getTime();

// Invented people, stations and record values
const station = (overrides: Partial<StationInfo>): StationInfo => ({
    espId: 1,
    deviceName: "Station 1",
    roomId: "main",
    personName: "Mira Quellbrook",
    registrantId: 1,
    avatarUrl: null,
    countryIso2: "PL",
    round: { eventId: "333", format: "a", attempts: [] },
    pendingPenalty: null,
    groupId: "333-r1-g1",
    // Stopped: the timer shows a time and isn't running
    time: 12340,
    inspection: null,
    timerRunning: false,
    inspectionRunning: false,
    cumulativeLimitCentiseconds: null,
    cumulativeRemainingCentiseconds: null,
    serverReceivedAt: NOW,
    lastSolve: null,
    ...overrides,
});

const records: PublicRecords = {
    fetchedAt: "2026-03-14T05:00:00.000Z",
    records: [
        {
            eventId: "333",
            type: "single",
            scope: "country",
            regionId: "PL",
            value: 588,
            setHere: false,
        },
        {
            eventId: "333",
            type: "average",
            scope: "country",
            regionId: "PL",
            value: 701,
            setHere: false,
        },
    ],
    continents: { PL: "_Europe" },
};

const rooms = [
    { id: "main", name: "Main hall", currentGroupIds: ["333-r1-g1"] },
];

const slide = (
    stations: StationInfo[],
    page?: { page: number; pages: number }
) => (
    <TvLiveSlide
        stations={stations}
        rooms={rooms}
        recordFor={createRecordLookup(records)}
        {...page}
    />
);

const renderSlide = (...args: Parameters<typeof slide>) =>
    render(slide(...args));

const numbered = (count: number) =>
    Array.from({ length: count }, (_, index) =>
        station({
            espId: index + 1,
            deviceName: `Station ${index + 1}`,
        })
    );

const card = (name: string) => screen.getByRole("article", { name });

describe("TV live solving slide (SPEC-017)", () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("shows a stopped time with the judge's +2 added, once", () => {
        renderSlide([station({ pendingPenalty: 2 })]);

        const shown = card("Station 1");
        expect(within(shown).getByText("14.34")).toBeTruthy();
        expect(within(shown).getAllByText("+2")).toHaveLength(1);
    });

    it("adds a +4 the judge picked, shown as +4", () => {
        renderSlide([station({ pendingPenalty: 4 })]);

        const shown = card("Station 1");
        expect(within(shown).getByText("16.34")).toBeTruthy();
        expect(within(shown).getByText("+4")).toBeTruthy();
    });

    it("shows a DNF the judge picked in place of the time", () => {
        const { rerender } = renderSlide([station({})]);
        expect(within(card("Station 1")).getByText("12.34")).toBeTruthy();
        rerender(slide([station({ pendingPenalty: -1 })]));

        expect(within(card("Station 1")).getByText("DNF")).toBeTruthy();
        expect(within(card("Station 1")).queryByText("12.34")).toBeNull();
    });

    it("tags a stopped time that would set a national record", () => {
        renderSlide([station({ time: 5700 })]);

        expect(within(card("Station 1")).getByText("NR")).toBeTruthy();
    });

    it("lists the solves with a dash for each to come, and the best average still possible", () => {
        renderSlide([
            station({
                round: {
                    eventId: "333",
                    format: "a",
                    attempts: [1210, 1030, 990, 1105],
                },
            }),
        ]);

        const solves = within(card("Station 1")).getByRole("list", {
            name: "Solves",
        });
        expect(within(solves).getByText("9.90")).toBeTruthy();
        expect(within(solves).getByLabelText("Solve 5 not yet")).toBeTruthy();
        expect(within(card("Station 1")).getByText("10.42–11.15")).toBeTruthy();
    });

    it("puts the record badge over the record solve", () => {
        renderSlide([
            station({
                round: { eventId: "333", format: "a", attempts: [574, 702] },
            }),
        ]);

        const solves = within(card("Station 1")).getByRole("list", {
            name: "Solves",
        });
        const [first, second] = within(solves).getAllByRole("listitem");
        expect(within(first).getByText("5.74")).toBeTruthy();
        expect(within(first).getByText("NR")).toBeTruthy();
        expect(within(second).getByText("7.02")).toBeTruthy();
        expect(within(second).queryByText("NR")).toBeNull();
    });

    it("shows an offline station as just its number", () => {
        renderSlide([
            station({
                espId: 6,
                deviceName: "Station 6",
                serverReceivedAt: NOW - 60_000,
            }),
        ]);

        const shown = card("Station 6: offline");
        expect(within(shown).getByText("6")).toBeTruthy();
        expect(within(shown).getByText("Offline")).toBeTruthy();
        expect(within(shown).queryByText("Mira Quellbrook")).toBeNull();
    });

    it("shows a station named without a number by its name", () => {
        renderSlide([
            station({
                espId: 9,
                deviceName: "Judge table",
                serverReceivedAt: NOW - 60_000,
            }),
        ]);

        expect(
            within(card("Judge table: offline")).getByText("Judge table")
        ).toBeTruthy();
    });

    it("shortens a long name to the first initial and surname", () => {
        renderSlide([
            station({ personName: "Wilhelmina Castellanos-Brightwater" }),
        ]);

        expect(
            within(card("Station 1")).getByText("W. Castellanos-Brightwater")
        ).toBeTruthy();
    });

    it("says so when no station has sent anything yet", () => {
        renderSlide([]);

        expect(
            screen.getByText(
                "Times will appear here once stations start sending data."
            )
        ).toBeTruthy();
    });

    it("fits 16 stations in 4 columns", () => {
        const { container } = renderSlide(
            Array.from({ length: 16 }, (_, index) =>
                station({
                    espId: index + 1,
                    deviceName: `Station ${index + 1}`,
                })
            )
        );

        const grid = container.firstElementChild as HTMLElement;
        expect(grid.style.gridTemplateColumns).toMatch(/^repeat\(4, /);
    });

    it("shows the second page of 20 stations at the first page's size", () => {
        const first = renderSlide(numbered(20), { page: 0, pages: 2 });
        const firstGrid = first.container.firstElementChild as HTMLElement;
        const firstColumns = firstGrid.style.gridTemplateColumns;
        first.unmount();

        const { container } = renderSlide(numbered(20), { page: 1, pages: 2 });
        const cards = screen.getAllByRole("article");
        expect(cards).toHaveLength(10);
        expect(cards[0].getAttribute("aria-label")).toMatch(/^Station 11\b/);
        expect(screen.queryByRole("article", { name: /^Station 1\b/ })).toBe(
            null
        );
        const grid = container.firstElementChild as HTMLElement;
        expect(grid.style.gridTemplateColumns).toBe(firstColumns);
    });
});
