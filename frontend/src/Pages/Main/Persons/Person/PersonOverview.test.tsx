import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import {
    AttemptStatus,
    AttemptType,
    Incident,
    PersonIncidents,
    Result,
    Warning,
} from "@/lib/interfaces";
import { PersonScheduleEntry } from "@/lib/personSchedule";

import PersonOverview from "./PersonOverview";

const entry = (
    activityCode: string,
    startTime: string,
    endTime: string,
    overrides: Partial<PersonScheduleEntry> = {}
): PersonScheduleEntry => ({
    key: `${activityCode}-${startTime}`,
    activityCode,
    name: activityCode,
    role: "Competitor",
    isCompetitor: true,
    stationNumber: null,
    roomName: "Main Hall",
    timezone: "UTC",
    startTime,
    endTime,
    isAssigned: true,
    ...overrides,
});

const schedule = [
    entry("333-r1-g2", "2026-04-18T09:00:00Z", "2026-04-18T09:40:00Z"),
    entry("222-r1-g1", "2026-04-18T11:00:00Z", "2026-04-18T11:40:00Z", {
        name: "2x2x2 Cube · Round 1 · Group 1",
        role: "Scrambler",
        isCompetitor: false,
        roomName: "Side Room",
    }),
    entry("pyram-r1-g2", "2026-04-18T12:30:00Z", "2026-04-18T13:00:00Z", {
        name: "Pyraminx · Round 1 · Group 2",
        stationNumber: 4,
    }),
    entry("skewb-r1-g1", "2026-04-19T10:00:00Z", "2026-04-19T10:30:00Z"),
];

const attempt = (attemptNumber: number, value: number) => ({
    id: `at${attemptNumber}`,
    attemptNumber,
    value,
    penalty: 0,
    type: AttemptType.STANDARD_ATTEMPT,
    status: AttemptStatus.STANDARD,
    replacedBy: null,
});

const results = [
    {
        id: "r1",
        eventId: "333",
        roundId: "333-r1",
        attempts: [
            attempt(1, 1207),
            attempt(2, 984),
            attempt(3, 1106),
            attempt(4, 1113),
            attempt(5, 1290),
        ],
    },
] as unknown as Result[];

const incidents = {
    attempts: [
        {
            id: "i1",
            attemptNumber: 2,
            status: AttemptStatus.UNRESOLVED,
            result: {
                id: "r2",
                roundId: "333-r1",
                person: { id: "p2", name: "Ben Example" },
            },
        } as unknown as Incident,
        {
            id: "i2",
            attemptNumber: 3,
            status: AttemptStatus.RESOLVED,
            result: {
                id: "r1",
                roundId: "333-r1",
                person: { id: "p1", name: "Anna Example" },
            },
        } as unknown as Incident,
    ],
    manual: [],
    noteworthy: [],
} as PersonIncidents;

const warnings = [
    { id: "w1", description: "Came late to judge" },
] as unknown as Warning[];

const renderOverview = (
    props: Partial<Parameters<typeof PersonOverview>[0]> = {}
) =>
    render(
        <MemoryRouter>
            <PersonOverview
                personId="p1"
                basePath="/persons/p1"
                eventIds={["333", "222", "pyram", "skewb"]}
                schedule={schedule}
                results={results}
                incidents={incidents}
                warnings={warnings}
                now={new Date("2026-04-18T11:20:00Z")}
                {...props}
            />
        </MemoryRouter>
    );

describe("PersonOverview", () => {
    it("shows where the person is now and where they go next", () => {
        renderOverview();
        const section = screen.getByRole("region", { name: "Now and next" });
        expect(within(section).getByText("Now · until 11:40")).toBeTruthy();
        expect(
            within(section).getByText(
                "Scrambler · 2x2x2 Cube · Round 1 · Group 1"
            )
        ).toBeTruthy();
        expect(within(section).getByText("Next · today")).toBeTruthy();
        expect(
            within(section).getByText("12:30–13:00 · Main Hall · Station 4")
        ).toBeTruthy();
    });

    it("says so when nothing is going on", () => {
        renderOverview({ now: new Date("2026-04-19T18:00:00Z") });
        expect(screen.getByText("Nothing right now")).toBeTruthy();
        expect(screen.getByText("Nothing else scheduled")).toBeTruthy();
    });

    it("links open incidents and warnings, not resolved ones", () => {
        renderOverview();
        const section = screen.getByRole("region", {
            name: "Needs attention",
        });
        const links = within(section).getAllByRole("link");
        expect(links).toHaveLength(2);
        expect(links[0].getAttribute("href")).toBe("/incidents/i1");
        expect(links[0].textContent).toContain("Judged Ben Example");
        expect(links[1].getAttribute("href")).toBe("/persons/p1/warnings");
        expect(links[1].textContent).toContain("Came late to judge");
    });

    it("leaves the attention block out when nothing is open", () => {
        renderOverview({ incidents: null, warnings: null });
        expect(
            screen.queryByRole("region", { name: "Needs attention" })
        ).toBeNull();
    });

    it("gives each event its result or its next group", () => {
        renderOverview();
        const rows = screen.getAllByRole("listitem").slice(-4);
        expect(rows[0].textContent).toContain("R1 avg 11.42");
        expect(rows[2].textContent).toContain("12:30 · Group 2");
        expect(rows[3].textContent).toContain("Sun 19 Apr, 10:00 · Group 1");
        expect(screen.getByRole("link", { name: "All results" })).toBeTruthy();
    });

    it("says so when the person has nothing at the competition", () => {
        renderOverview({ eventIds: [], schedule: [] });
        expect(screen.getByText("No events or assignments.")).toBeTruthy();
    });

    it("marks an event the person is competing in right now", () => {
        renderOverview({ now: new Date("2026-04-18T09:10:00Z") });
        expect(screen.getByText("Competing now")).toBeTruthy();
    });

    it("lists the person's phones with when they were added and last used", () => {
        renderOverview({
            phones: [
                {
                    id: "ph1",
                    source: "cloud",
                    createdAt: new Date(2026, 0, 10, 9).toISOString(),
                    lastUsedAt: new Date(2026, 3, 18, 10, 5).toISOString(),
                },
                {
                    id: "ph2",
                    source: "cloud",
                    createdAt: new Date(2026, 1, 2, 9).toISOString(),
                    lastUsedAt: null,
                },
            ],
        });
        expect(screen.getByText("Phones")).toBeTruthy();
        expect(
            screen.getByText(/^Added 10 Jan 2026 · Last used 18 Apr/)
        ).toBeTruthy();
        expect(
            screen.getByText("Added 2 Feb 2026 · Not used yet")
        ).toBeTruthy();
        expect(screen.queryByRole("button", { name: /remove/i })).toBeNull();
    });

    it("shows no phones section without phones", () => {
        renderOverview();
        expect(screen.queryByText("Phones")).toBeNull();
    });
});
