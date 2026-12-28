import { beforeEach, describe, expect, it } from "vitest";
import { Competition } from "wcif-helpers";

import { GroupProgress } from "@/lib/rooms";
import {
    competitionDayToQueryDate,
    estimateGroupEnd,
    findGroupSchedule,
    formatCompetitionDay,
    formatRealTime,
    formatStartTime,
    formatTimeRange,
    getCompetitionDays,
    getDefaultCompetitionDay,
    getFinishingLabel,
    getGroupPlaceLabel,
    getNextActivityInRoom,
    getRoomScheduleStatus,
    getScheduleOffsetMinutes,
    getScheduleRooms,
    getScheduleRoundDetails,
    getScheduleStatus,
    getStartLabel,
    isLastGroupInRoom,
    sortRoomsBySchedule,
} from "@/lib/schedule";

const wcif = {
    events: [
        { id: "333", rounds: [{ id: "333-r1", format: "a" }] },
        { id: "pyram", rounds: [{ id: "pyram-r1", format: "a" }] },
    ],
    schedule: {
        venues: [
            {
                timezone: "Europe/Warsaw",
                rooms: [
                    {
                        name: "Main room",
                        activities: [
                            {
                                activityCode: "333-r1",
                                startTime: "2026-04-18T08:00:00Z",
                                endTime: "2026-04-18T10:00:00Z",
                                childActivities: [
                                    {
                                        activityCode: "333-r1-g1",
                                        startTime: "2026-04-18T08:00:00Z",
                                        endTime: "2026-04-18T09:00:00Z",
                                    },
                                    {
                                        activityCode: "333-r1-g2",
                                        startTime: "2026-04-18T09:00:00Z",
                                        endTime: "2026-04-18T10:00:00Z",
                                    },
                                ],
                            },
                            {
                                activityCode: "other-lunch",
                                name: "Lunch",
                                startTime: "2026-04-18T10:00:00Z",
                                endTime: "2026-04-18T10:45:00Z",
                                childActivities: [],
                            },
                            {
                                activityCode: "pyram-r1",
                                startTime: "2026-04-18T10:45:00Z",
                                endTime: "2026-04-18T11:30:00Z",
                                childActivities: [],
                            },
                        ],
                    },
                    {
                        name: "Side room",
                        activities: [
                            {
                                activityCode: "333-r1",
                                startTime: "2026-04-18T08:00:00Z",
                                endTime: "2026-04-18T09:00:00Z",
                                childActivities: [
                                    {
                                        activityCode: "333-r1-g3",
                                        startTime: "2026-04-18T08:00:00Z",
                                        endTime: "2026-04-18T09:00:00Z",
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    },
} as unknown as Competition;

beforeEach(() => {
    localStorage.setItem(
        "fkmtime-events",
        JSON.stringify([
            { id: "333", name: "3x3x3 Cube", shortName: "3x3" },
            { id: "pyram", name: "Pyraminx", shortName: "Pyra" },
        ])
    );
});

describe("findGroupSchedule", () => {
    it("locates the group, its position and times in the room", () => {
        expect(findGroupSchedule(wcif, "333-r1-g2", "Main room")).toEqual({
            groupId: "333-r1-g2",
            roundId: "333-r1",
            roomName: "Main room",
            timezone: "Europe/Warsaw",
            groupNumber: 2,
            groupCount: 2,
            position: 2,
            startTime: "2026-04-18T09:00:00Z",
            endTime: "2026-04-18T10:00:00Z",
        });
    });

    it("respects the room and finds groups scheduled elsewhere", () => {
        expect(
            findGroupSchedule(wcif, "333-r1-g3", "Main room")
        ).toBeUndefined();
        expect(findGroupSchedule(wcif, "333-r1-g3")?.roomName).toBe(
            "Side room"
        );
    });
});

describe("group place in the room", () => {
    it("counts the room's own groups, whatever their numbers", () => {
        const side = findGroupSchedule(wcif, "333-r1-g3", "Side room")!;
        expect(side.position).toBe(1);
        expect(side.groupCount).toBe(1);
        expect(isLastGroupInRoom(side)).toBe(true);
        expect(getGroupPlaceLabel(side)).toBe("Group 3 · the only one here");

        const first = findGroupSchedule(wcif, "333-r1-g1", "Main room")!;
        expect(getGroupPlaceLabel(first)).toBe("Group 1 · 1 of 2 here");
        expect(isLastGroupInRoom(first)).toBe(false);
    });

    it("orders the room's groups by start time, not by their order in the WCIF", () => {
        const venue = wcif.schedule.venues[0];
        const round = venue.rooms[0].activities[0];
        const reversed = {
            ...wcif,
            schedule: {
                venues: [
                    {
                        ...venue,
                        rooms: [
                            {
                                ...venue.rooms[0],
                                activities: [
                                    {
                                        ...round,
                                        childActivities: [
                                            ...(round.childActivities ?? []),
                                        ].reverse(),
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        } as unknown as Competition;
        expect(
            findGroupSchedule(reversed, "333-r1-g1", "Main room")?.position
        ).toBe(1);
    });
});

describe("getRoomScheduleStatus", () => {
    it("never says a running room starts later; it is ahead", () => {
        // 333-r1-g2 in the Main room is scheduled 09:00–10:00
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                ["333-r1-g2"],
                [],
                new Date("2026-04-18T08:30:00Z")
            )
        ).toEqual({ label: "30 min ahead", tone: "neutral" });
    });

    it("judges a running room by its group furthest behind", () => {
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                ["333-r1-g1", "333-r1-g2"],
                [],
                new Date("2026-04-18T09:30:00Z")
            )
        ).toEqual({ label: "30 min behind", tone: "warning" });
    });

    it("shows when an empty room starts its next group", () => {
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                [],
                ["333-r1-g2"],
                new Date("2026-04-18T08:00:00Z")
            )
        ).toEqual({ label: "Starts 11:00", tone: "neutral" });
    });

    it("has no status for an empty room with nothing next", () => {
        expect(getRoomScheduleStatus(wcif, "Main room", [], [])).toBeNull();
    });
});

describe("estimateGroupEnd", () => {
    // 333-r1-g2 in the Main room is scheduled 09:00–10:00
    const schedule = {
        roundId: "333-r1",
        startTime: "2026-04-18T09:00:00Z",
        endTime: "2026-04-18T10:00:00Z",
    };
    const at = (time: string) => new Date(`2026-04-18T${time}Z`);
    const progress = (
        entered: number,
        expected: number,
        firstAttemptAt: string | null,
        state?: "inProgress" | "waitingForCompetitors" | "finished"
    ): GroupProgress => ({
        groupId: "333-r1-g2",
        roundId: "333-r1",
        competitors: expected / 5,
        finished: 0,
        entered,
        expected,
        expectedIsFinal: true,
        firstAttemptAt: firstAttemptAt && `2026-04-18T${firstAttemptAt}Z`,
        wait: state && {
            state,
            notStarted: [],
            solving: 0,
            incidents: 0,
            extras: 0,
            movesOnAt: null,
        },
    });

    it("assumes the planned pace until a quarter of the attempts are in", () => {
        // 100 attempts in 60 min is 36 s each; 90 left is 54 min
        expect(
            estimateGroupEnd(
                schedule,
                progress(10, 100, "09:01:00"),
                wcif,
                at("09:15:00")
            )
        ).toEqual(at("10:09:00"));
    });

    it("goes by the pace measured since the first attempt after that", () => {
        // 50 attempts in 25 min is 30 s each; 50 left is 25 min
        expect(
            estimateGroupEnd(
                schedule,
                progress(50, 100, "09:05:00"),
                wcif,
                at("09:30:00")
            )
        ).toEqual(at("09:55:00"));
    });

    it("gives a group nobody has solved in yet its whole slot from now", () => {
        expect(
            estimateGroupEnd(
                schedule,
                progress(0, 100, null),
                wcif,
                at("09:10:00")
            )
        ).toEqual(at("10:10:00"));
    });

    it("finishes a finished group now", () => {
        expect(
            estimateGroupEnd(
                schedule,
                progress(100, 100, "09:01:00", "finished"),
                wcif,
                at("09:45:00")
            )
        ).toEqual(at("09:45:00"));
    });

    it("can't tell while only competitors who haven't started are left", () => {
        expect(
            estimateGroupEnd(
                schedule,
                progress(60, 100, "09:01:00", "waitingForCompetitors"),
                wcif,
                at("09:45:00")
            )
        ).toBeUndefined();
    });

    it("can't tell for a head-to-head round", () => {
        const h2h = {
            ...wcif,
            events: [{ id: "333", rounds: [{ id: "333-r1", format: "h" }] }],
        } as unknown as Competition;
        expect(
            estimateGroupEnd(
                schedule,
                progress(10, 10, "09:01:00"),
                h2h,
                at("09:30:00")
            )
        ).toBeUndefined();
    });

    it("can't tell without progress or competitors", () => {
        expect(
            estimateGroupEnd(schedule, undefined, wcif, at("09:30:00"))
        ).toBeUndefined();
        expect(
            estimateGroupEnd(
                schedule,
                progress(0, 0, null),
                wcif,
                at("09:30:00")
            )
        ).toBeUndefined();
    });

    it("labels when a running group will likely finish", () => {
        const now = at("09:30:00");
        expect(getFinishingLabel(at("10:09:40"), now, "Europe/Warsaw")).toBe(
            "Finishing about 12:09"
        );
        // Finished: nothing left to finish
        expect(getFinishingLabel(now, now, "Europe/Warsaw")).toBeNull();
        expect(getFinishingLabel(undefined, now)).toBeNull();
    });
});

describe("getRoomScheduleStatus with progress", () => {
    const at = (time: string) => new Date(`2026-04-18T${time}Z`);
    const progressOf =
        (byGroup: Record<string, Partial<GroupProgress>>) =>
        (groupId: string): GroupProgress | undefined =>
            byGroup[groupId] && {
                groupId,
                roundId: "333-r1",
                competitors: 20,
                finished: 0,
                entered: 0,
                expected: 100,
                expectedIsFinal: true,
                firstAttemptAt: null,
                ...byGroup[groupId],
            };

    it("is behind early when the group runs slower than planned", () => {
        // 09:00–10:00; 25 of 100 in after 20 min is 48 s each, 75 left
        // is 60 min, so 10:30
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                ["333-r1-g2"],
                [],
                at("09:30:00"),
                progressOf({
                    "333-r1-g2": {
                        entered: 25,
                        firstAttemptAt: "2026-04-18T09:10:00Z",
                    },
                })
            )
        ).toEqual({ label: "~30 min behind", tone: "warning" });
    });

    it("is ahead when the group will finish early", () => {
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                ["333-r1-g2"],
                [],
                at("09:30:00"),
                progressOf({
                    "333-r1-g2": {
                        entered: 50,
                        firstAttemptAt: "2026-04-18T09:05:00Z",
                    },
                })
            )
        ).toEqual({ label: "~5 min ahead", tone: "neutral" });
    });

    it("is on time within 3 minutes of the scheduled end", () => {
        // 40 of 80 in 30 min, 40 left is 30 min more: 10:00 plus a bit
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                ["333-r1-g2"],
                [],
                at("09:32:00"),
                progressOf({
                    "333-r1-g2": {
                        entered: 40,
                        expected: 80,
                        firstAttemptAt: "2026-04-18T09:01:00Z",
                    },
                })
            )
        ).toEqual({ label: "On time", tone: "success" });
    });

    it("goes by the clock while only competitors who haven't started are left", () => {
        const waiting = progressOf({
            "333-r1-g2": {
                entered: 60,
                firstAttemptAt: "2026-04-18T09:01:00Z",
                wait: {
                    state: "waitingForCompetitors",
                    notStarted: [],
                    solving: 0,
                    incidents: 0,
                    extras: 0,
                    movesOnAt: null,
                },
            },
        });
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                ["333-r1-g2"],
                [],
                at("09:30:00"),
                waiting
            )
        ).toEqual({ label: "On time", tone: "success" });
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                ["333-r1-g2"],
                [],
                at("10:05:00"),
                waiting
            )
        ).toEqual({ label: "5 min behind", tone: "warning" });
    });

    it.each([
        ["333-r1-g1", "333-r1-g2"],
        ["333-r1-g2", "333-r1-g1"],
    ])(
        "judges the room by the group estimated furthest behind with %s first",
        (first, second) => {
            expect(
                getRoomScheduleStatus(
                    wcif,
                    "Main room",
                    [first, second],
                    [],
                    at("09:30:00"),
                    progressOf({
                        // Group 1 finished 30 min late.
                        "333-r1-g1": { entered: 100, finished: 20 },
                        // 25 in 25 min, 75 left: 10:45 against a 10:00 finish.
                        "333-r1-g2": {
                            entered: 25,
                            firstAttemptAt: "2026-04-18T09:05:00Z",
                        },
                    })
                )
            ).toEqual({ label: "~45 min behind", tone: "warning" });
        }
    );

    it("is behind when an empty room is late starting its next group", () => {
        expect(
            getRoomScheduleStatus(
                wcif,
                "Main room",
                [],
                ["333-r1-g2"],
                at("09:12:00")
            )
        ).toEqual({ label: "12 min behind", tone: "warning" });
    });
});

describe("getScheduleOffsetMinutes", () => {
    const start = "2026-04-18T09:00:00Z";
    const end = "2026-04-18T10:00:00Z";

    it("is 0 while the group runs inside its slot", () => {
        expect(
            getScheduleOffsetMinutes(
                start,
                end,
                new Date("2026-04-18T09:30:00Z")
            )
        ).toBe(0);
    });

    it("counts minutes behind once the slot has ended", () => {
        expect(
            getScheduleOffsetMinutes(
                start,
                end,
                new Date("2026-04-18T10:03:30Z")
            )
        ).toBe(4);
    });

    it("counts minutes ahead before the slot starts", () => {
        expect(
            getScheduleOffsetMinutes(
                start,
                end,
                new Date("2026-04-18T08:55:00Z")
            )
        ).toBe(-5);
    });

    it("describes the group's status in words", () => {
        const at = (time: string) => new Date(`2026-04-18T${time}Z`);
        expect(getScheduleStatus(start, end, "UTC", at("09:30:00"))).toEqual({
            label: "On time",
            tone: "success",
        });
        expect(getScheduleStatus(start, end, "UTC", at("10:12:00"))).toEqual({
            label: "12 min behind",
            tone: "warning",
        });
        expect(getScheduleStatus(start, end, "UTC", at("11:05:00"))).toEqual({
            label: "1 h 5 min behind",
            tone: "warning",
        });
        expect(getScheduleStatus(start, end, "UTC", at("08:50:00"))).toEqual({
            label: "10 min ahead",
            tone: "neutral",
        });
    });

    it("shows the start time while the group is more than 15 min away", () => {
        expect(
            getScheduleStatus(
                start,
                end,
                "Europe/Warsaw",
                new Date("2026-04-18T00:12:00Z")
            )
        ).toEqual({ label: "Starts 11:00", tone: "neutral" });
    });
});

describe("getNextActivityInRoom", () => {
    it("returns the next group while the round still has groups left", () => {
        expect(
            getNextActivityInRoom(wcif, "Main room", "2026-04-18T09:00:00Z")
        ).toEqual({
            name: "3x3x3 Cube · Round 1 · Group 2",
            startTime: "2026-04-18T09:00:00Z",
            endTime: "2026-04-18T10:00:00Z",
        });
    });

    it("returns breaks by their name after the last group", () => {
        expect(
            getNextActivityInRoom(wcif, "Main room", "2026-04-18T10:00:00Z")
        ).toEqual({
            name: "Lunch",
            startTime: "2026-04-18T10:00:00Z",
            endTime: "2026-04-18T10:45:00Z",
        });
    });

    it("falls back to the round when it has no groups", () => {
        expect(
            getNextActivityInRoom(wcif, "Main room", "2026-04-18T10:30:00Z")
                ?.name
        ).toBe("Pyraminx · Round 1");
    });

    it("returns undefined when nothing is left", () => {
        expect(
            getNextActivityInRoom(wcif, "Main room", "2026-04-18T12:00:00Z")
        ).toBeUndefined();
    });
});

describe("formatStartTime", () => {
    const now = new Date("2030-05-04T08:00:00Z");

    it("gives the venue's time, with the day when it isn't today", () => {
        expect(
            formatStartTime("2030-05-04T09:00:00Z", "Europe/Warsaw", now)
        ).toBe("11:00");
        expect(
            formatStartTime("2030-05-05T09:00:00Z", "Europe/Warsaw", now)
        ).toMatch(/^Sun,? 11:00$/);
    });
});

describe("formatTimeRange", () => {
    it("formats in the venue timezone", () => {
        expect(
            formatTimeRange(
                "2026-04-18T08:30:00Z",
                "2026-04-18T10:00:00Z",
                "Europe/Warsaw"
            )
        ).toBe("10:30–12:00");
    });
});

describe("getStartLabel", () => {
    it("names the next group of the same round", () => {
        expect(getStartLabel(["333-r1-g2"], ["333-r1-g3"])).toBe(
            "Start group 3"
        );
    });

    it("names the round when the next group is from another round", () => {
        expect(getStartLabel(["333-r1-g2"], ["pyram-r1-g1"])).toBe(
            "Start Pyra R1 · Group 1"
        );
    });

    it("returns null when the schedule has nothing next", () => {
        expect(getStartLabel(["333-r1-g2"], [])).toBeNull();
    });

    it("names no single group when the room moves to several", () => {
        expect(getStartLabel(["333-r1-g2"], ["333-r1-g3", "pyram-r1-g1"])).toBe(
            "Start next groups"
        );
    });
});

describe("getScheduleRooms", () => {
    const venue = (id: number, name: string, rooms: string[]) => ({
        id,
        name,
        timezone: "Europe/Warsaw",
        rooms: rooms.map((room, index) => ({
            id: id * 10 + index,
            name: room,
            activities: [],
        })),
    });

    it("uses the room name when there is one venue", () => {
        const rooms = getScheduleRooms({
            schedule: { venues: [venue(1, "Sports hall", ["Main", "Side"])] },
        } as unknown as Competition);
        expect(rooms.map((room) => [room.key, room.label])).toEqual([
            ["1:10", "Main"],
            ["1:11", "Side"],
        ]);
    });

    it("prefixes the venue when there are several", () => {
        const rooms = getScheduleRooms({
            schedule: {
                venues: [
                    venue(1, "Sports hall", ["Main"]),
                    venue(2, "School", ["Gym"]),
                ],
            },
        } as unknown as Competition);
        expect(rooms.map((room) => room.label)).toEqual([
            "Sports hall · Main",
            "School · Gym",
        ]);
    });
});

describe("competition days", () => {
    it("lists every day from the start date, across a month end", () => {
        expect(getCompetitionDays("2026-04-30", 3)).toEqual([
            "2026-04-30",
            "2026-05-01",
            "2026-05-02",
        ]);
    });

    it("opens on today while the competition runs, else on its first day", () => {
        const days = ["2026-04-18", "2026-04-19"];
        expect(
            getDefaultCompetitionDay(days, new Date(2026, 3, 19, 23, 30))
        ).toBe("2026-04-19");
        expect(getDefaultCompetitionDay(days, new Date(2026, 3, 25))).toBe(
            "2026-04-18"
        );
    });

    it("labels a day and asks the backend about its noon", () => {
        expect(formatCompetitionDay("2026-04-18")).toBe("Sat 18 Apr");
        expect(competitionDayToQueryDate("2026-04-18").toISOString()).toBe(
            "2026-04-18T12:00:00.000Z"
        );
    });
});

describe("formatRealTime", () => {
    it("is null before the first device attempt", () => {
        expect(formatRealTime(null, null)).toBeNull();
    });

    it("shows the start alone while only one attempt is in", () => {
        expect(
            formatRealTime("2026-04-18T08:04:00Z", null, "Europe/Warsaw")
        ).toBe("Started 10:04");
    });

    it("shows the range in the venue's timezone", () => {
        expect(
            formatRealTime(
                "2026-04-18T08:04:00Z",
                "2026-04-18T09:52:00Z",
                "Europe/Warsaw"
            )
        ).toBe("10:04–11:52");
    });
});

describe("getScheduleRoundDetails", () => {
    const competition = {
        events: [
            {
                id: "333",
                rounds: [
                    {
                        id: "333-r1",
                        format: "a",
                        timeLimit: {
                            centiseconds: 60000,
                            cumulativeRoundIds: [],
                        },
                        cutoff: { numberOfAttempts: 2, resultValue: 3000 },
                        advancementCondition: null,
                    },
                    {
                        id: "333-r2",
                        format: "a",
                        timeLimit: {
                            centiseconds: 60000,
                            cumulativeRoundIds: [],
                        },
                        cutoff: null,
                        participationRuleset: {
                            participationSource: {
                                type: "round",
                                resultCondition: { type: "ranking", value: 16 },
                            },
                        },
                    },
                ],
            },
        ],
    } as unknown as Competition;

    it("describes a round with its limits and how many proceed", () => {
        expect(getScheduleRoundDetails("333-r1", competition)).toMatchObject({
            timeLimit: "10:00.00",
            cutoff: "30.00 (2 attempts)",
            proceeds: "Top 16",
        });
    });

    it("leaves proceed out for the final", () => {
        expect(
            getScheduleRoundDetails("333-r2", competition)?.proceeds
        ).toBeUndefined();
    });

    it("is null for breaks", () => {
        expect(getScheduleRoundDetails("other-lunch", competition)).toBeNull();
    });
});

describe("sortRoomsBySchedule", () => {
    const venuesWcif = {
        schedule: {
            venues: [
                { rooms: [{ name: "Main Hall" }, { name: "Side Hall" }] },
                { rooms: [{ name: "Annex" }] },
            ],
        },
    } as unknown as Competition;

    it("follows the schedule's venues and rooms, whatever order comes in", () => {
        const rooms = [
            { name: "Annex" },
            { name: "Side Hall" },
            { name: "Main Hall" },
        ];
        expect(
            sortRoomsBySchedule(rooms, venuesWcif).map((r) => r.name)
        ).toEqual(["Main Hall", "Side Hall", "Annex"]);
    });

    it("puts rooms the schedule doesn't name last, by name", () => {
        const rooms = [{ name: "Zeta" }, { name: "Alpha" }, { name: "Annex" }];
        expect(
            sortRoomsBySchedule(rooms, venuesWcif).map((r) => r.name)
        ).toEqual(["Annex", "Alpha", "Zeta"]);
    });
});
