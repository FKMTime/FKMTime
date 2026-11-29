import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearQueryCache } from "@/lib/queryCache";
import { renderWithQueryClient } from "@/test/queryClient";

import AttendanceStatistics from "./AttendanceStatistics/AttendanceStatistics";
import MostMissedAssignments from "./MostMissedAssignments/MostMissedAssignments";

const { activities, statistics } = vi.hoisted(() => {
    const person = (
        personId: string,
        personName: string,
        roles: string[],
        counts: Record<string, number | null>
    ) => ({
        personId,
        personName,
        roles,
        assigned: 0,
        present: 0,
        late: 0,
        absent: 0,
        replaced: 0,
        leftEarly: 0,
        noShow: 0,
        extraHelp: 0,
        attendancePct: null,
        judgingMinutes: 0,
        scramblingMinutes: 0,
        ...counts,
    });
    const summary = (counts: Record<string, number | null>) => ({
        attendancePct: null,
        covered: 0,
        expected: 0,
        late: 0,
        replaced: 0,
        absent: 0,
        leftEarly: 0,
        noShows: 0,
        extraHelp: 0,
        ...counts,
    });
    const ben = person("p2", "Ben Test", ["JUDGE"], {
        assigned: 2,
        present: 1,
        absent: 1,
        attendancePct: 50,
    });
    const ada = person("p1", "Ada Demo", ["JUDGE", "RUNNER"], {
        assigned: 3,
        present: 3,
        late: 1,
        attendancePct: 100,
        judgingMinutes: 40,
    });
    const cy = person("p3", "Cy Helper", ["RUNNER"], { extraHelp: 2 });
    const helper = (personName: string, steppedIn: number, extraHelp = 1) => ({
        personId: personName,
        personName,
        steppedIn,
        steppedInFor: Math.min(steppedIn, 2),
        extraHelp,
    });
    return {
        activities: (n: number) =>
            Array.from({ length: n }, (_, i) => ({
                id: `x${i}`,
                groupId: "333-r1-g1",
                role: "JUDGE",
            })),
        statistics: {
            summary: summary({
                attendancePct: 80,
                covered: 4,
                expected: 5,
                late: 1,
                absent: 1,
                noShows: 1,
                extraHelp: 2,
            }),
            persons: [ada, ben, cy],
            rounds: [
                {
                    roundId: "222-r1",
                    roundName: "2x2 - R1",
                    expected: 2,
                    covered: 2,
                    attendancePct: 100,
                },
                {
                    roundId: "333-r1",
                    roundName: "3x3 - R1",
                    expected: 3,
                    covered: 2,
                    attendancePct: 66.7,
                },
            ],
            days: [
                {
                    date: "2026-11-14",
                    expected: 3,
                    covered: 3,
                    attendancePct: 100,
                    firstGroups: {
                        expected: 1,
                        covered: 1,
                        attendancePct: 100,
                    },
                },
                {
                    date: "2026-11-15",
                    expected: 2,
                    covered: 1,
                    attendancePct: 50,
                    firstGroups: { expected: 2, covered: 1, attendancePct: 50 },
                },
            ],
            helpers: [
                helper("Cy Helper", 3, 2),
                helper("Dee Helper", 1),
                helper("Eve Helper", 0),
                helper("Fay Helper", 0),
                helper("Gus Helper", 0),
                helper("Hal Helper", 0),
            ],
            mismatches: [
                {
                    kind: "absentButWorked",
                    personId: "p2",
                    personName: "Ben Test",
                    groupId: "333-r1-g1",
                    role: "JUDGE",
                    status: "ABSENT",
                    entries: 4,
                    minutes: 12,
                },
                {
                    kind: "notOnList",
                    personId: "p9",
                    personName: "Eve Scrambler",
                    groupId: "333-r1-g1",
                    role: "SCRAMBLER",
                    status: null,
                    entries: 1,
                    minutes: 0,
                },
            ],
            byRole: {
                JUDGE: {
                    summary: summary({
                        attendancePct: 75,
                        covered: 3,
                        expected: 4,
                        absent: 1,
                    }),
                    persons: [
                        { ...ada, roles: ["JUDGE"], assigned: 2, present: 2 },
                        ben,
                    ],
                    rounds: [],
                    days: [],
                    helpers: [],
                    mismatches: [],
                },
                RUNNER: {
                    summary: summary({
                        attendancePct: 100,
                        covered: 1,
                        expected: 1,
                        late: 1,
                        extraHelp: 2,
                    }),
                    persons: [
                        {
                            ...ada,
                            roles: ["RUNNER"],
                            assigned: 1,
                            present: 1,
                        },
                        cy,
                    ],
                    rounds: [],
                    days: [],
                    helpers: [helper("Cy Helper", 0, 2)],
                    mismatches: [],
                },
            },
        },
    };
});
vi.mock("@/lib/attendance", () => ({
    attendanceStatisticsQuery: {
        key: "attendance/statistics",
        fetch: vi.fn().mockResolvedValue(statistics),
    },
    mostMissedAssignmentsQuery: {
        key: "attendance/missed",
        fetch: vi.fn().mockResolvedValue([
            {
                person: { id: "p1", name: "Ada Demo", registrantId: 1 },
                missedAssignments: activities(2),
                missedAssignmentsCount: 2,
                lateAssignments: [],
                lateAssignmentsCount: 0,
                presentButReplacedAssignments: [],
                presentButReplacedAssignmentsCount: 0,
                leftEarlyAssignments: [],
                leftEarlyAssignmentsCount: 0,
                noShowAssignments: activities(1),
                noShowAssignmentsCount: 1,
                comments: [],
                commentsCount: 0,
            },
            {
                person: { id: "p2", name: "Ben Test", registrantId: 2 },
                missedAssignments: [],
                missedAssignmentsCount: 0,
                lateAssignments: activities(1),
                lateAssignmentsCount: 1,
                presentButReplacedAssignments: [],
                presentButReplacedAssignmentsCount: 0,
                leftEarlyAssignments: activities(1),
                leftEarlyAssignmentsCount: 1,
                noShowAssignments: [],
                noShowAssignmentsCount: 0,
                comments: [],
                commentsCount: 0,
            },
        ]),
    },
}));

beforeEach(() => clearQueryCache());

describe("AttendanceStatistics", () => {
    const renderPage = () =>
        renderWithQueryClient(
            <MemoryRouter>
                <AttendanceStatistics />
            </MemoryRouter>
        );
    const tile = (label: string) =>
        screen.getByText(label, { selector: "dt" }).parentElement!;
    const names = () =>
        screen
            .getAllByRole("row")
            .slice(1)
            .map(
                (row) =>
                    within(row).getAllByRole("cell")[0].firstChild?.textContent
            );

    it("shows summary tiles and the per-round breakdown", async () => {
        renderPage();
        expect(
            await screen.findByText("4 of 5 assignments covered")
        ).toBeTruthy();
        expect(within(tile("Attendance")).getByText("80%")).toBeTruthy();
        expect(within(tile("Extra help")).getByText("2")).toBeTruthy();
        expect(screen.getByText("1 not coming for the day")).toBeTruthy();
        const rounds = within(
            screen.getByRole("region", { name: "By round" })
        ).getAllByRole("listitem");
        expect(rounds.map((round) => round.getAttribute("aria-label"))).toEqual(
            ["2x2 - R1: 100%, 2 of 2 covered", "3x3 - R1: 67%, 2 of 3 covered"]
        );
    });

    it("shows each day with its first group, and who helped out", async () => {
        renderPage();
        const days = within(
            await screen.findByRole("region", { name: "By day" })
        ).getAllByRole("listitem");
        expect(days.map((day) => day.getAttribute("aria-label"))).toEqual([
            "Sat 14 Nov: 100%, 3 of 3 covered. First group of the day: 100% (1/1)",
            "Sun 15 Nov: 50%, 1 of 2 covered. First group of the day: 50% (1/2)",
        ]);
        const helping = screen.getByRole("region", { name: "Helping out" });
        expect(
            within(helping).getByLabelText(
                "Cy Helper: stepped in 3 times for 2 people, 2 extra help"
            )
        ).toBeTruthy();
        expect(
            within(helping).getByLabelText(
                "Dee Helper: stepped in once for 1 person, 1 extra help"
            )
        ).toBeTruthy();
        // The sixth waits behind "Show all"
        expect(within(helping).queryByText("Hal Helper")).toBeNull();
        await userEvent.click(
            within(helping).getByRole("button", { name: "Show all 6" })
        );
        expect(
            within(helping).getByLabelText("Hal Helper: 1 extra help")
        ).toBeTruthy();
    });

    it("shows time judged, and attendance that disagrees with the attempts", async () => {
        renderPage();
        await screen.findByText("4 of 5 assignments covered");
        expect(screen.getByRole("button", { name: "Judging" })).toBeTruthy();
        expect(screen.getByText("40 min")).toBeTruthy();
        // Nobody scrambled in this view: no column for it
        expect(screen.queryByRole("button", { name: "Scrambling" })).toBeNull();
        const card = screen.getByRole("region", {
            name: "Attendance vs attempts",
        });
        expect(
            within(card)
                .getAllByRole("listitem")
                .map((item) => item.getAttribute("aria-label"))
        ).toEqual([
            "Ben Test, 3x3x3 Cube, R1, G1: Marked absent, but judged 4 attempts over 12 min",
            "Eve Scrambler, 3x3x3 Cube, R1, G1: Scrambled 1 attempt, but isn't on the attendance list",
        ]);
    });

    it("sorts by column, keeps extra-help-only people last, and searches", async () => {
        renderPage();
        await screen.findByText("4 of 5 assignments covered");
        // Lowest attendance first; no percentage goes last
        expect(names()).toEqual(["Ben Test", "Ada Demo", "Cy Helper"]);
        await userEvent.click(
            screen.getByRole("button", { name: /Attendance/ })
        );
        expect(names()).toEqual(["Ada Demo", "Ben Test", "Cy Helper"]);
        await userEvent.click(
            screen.getByRole("button", { name: /Extra help/ })
        );
        expect(names()[2]).toBe("Cy Helper");
        await userEvent.type(screen.getByLabelText("Search staff"), "ben");
        expect(names()).toEqual(["Ben Test"]);
    });

    it("filters everything by role", async () => {
        renderPage();
        await screen.findByText("4 of 5 assignments covered");
        await userEvent.click(screen.getByRole("radio", { name: "Runner" }));
        expect(screen.getByText("1 of 1 assignments covered")).toBeTruthy();
        expect(names()).toEqual(["Ada Demo", "Cy Helper"]);
        // The per-round and per-day breakdowns have nothing for this role
        expect(screen.queryByRole("region", { name: "By round" })).toBeNull();
        expect(screen.queryByRole("region", { name: "By day" })).toBeNull();
        expect(
            within(
                screen.getByRole("region", { name: "Helping out" })
            ).getAllByRole("listitem")
        ).toHaveLength(1);
        await userEvent.click(screen.getByRole("radio", { name: "All roles" }));
        expect(names()).toHaveLength(3);
    });
});

describe("MostMissedAssignments", () => {
    it("filters people by what they missed and shows count chips", async () => {
        renderWithQueryClient(
            <MemoryRouter>
                <MostMissedAssignments />
            </MemoryRouter>
        );
        expect(await screen.findByText("2 missed")).toBeTruthy();
        expect(screen.getByText("1 late")).toBeTruthy();
        await userEvent.click(screen.getByRole("radio", { name: /Late/ }));
        expect(screen.queryByText("2 missed")).toBeNull();
        expect(screen.getByText("1 late")).toBeTruthy();
    });

    it("filters by who left early and who wasn't coming", async () => {
        renderWithQueryClient(
            <MemoryRouter>
                <MostMissedAssignments />
            </MemoryRouter>
        );
        expect(await screen.findByText("1 not coming")).toBeTruthy();
        expect(screen.getByText("1 left early")).toBeTruthy();
        await userEvent.click(
            screen.getByRole("radio", { name: /Left early/ })
        );
        expect(screen.queryByText("Ada Demo")).toBeNull();
        expect(screen.getByText("Ben Test")).toBeTruthy();
        await userEvent.click(
            screen.getByRole("radio", { name: /Not coming/ })
        );
        expect(screen.getByText("Ada Demo")).toBeTruthy();
        expect(screen.queryByText("Ben Test")).toBeNull();
    });
});
