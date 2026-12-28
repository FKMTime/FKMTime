import { describe, expect, it } from "vitest";
import { Competition as WCIF } from "wcif-helpers";

import { Room } from "../interfaces";
import { missingCount, restOfToday, roomNowNext } from "../venueSlides";

const group = (code: string, start: string, end: string) => ({
    id: Math.random(),
    activityCode: code,
    name: code,
    startTime: `2026-12-13T${start}:00Z`,
    endTime: `2026-12-13T${end}:00Z`,
    childActivities: [],
});

const wcif = {
    schedule: {
        venues: [
            {
                timezone: "UTC",
                rooms: [
                    {
                        id: 1,
                        name: "Main hall",
                        color: "#ff0000",
                        activities: [
                            {
                                ...group("333-r1", "09:00", "10:00"),
                                childActivities: [
                                    group("333-r1-g1", "09:00", "09:30"),
                                    group("333-r1-g2", "09:30", "10:00"),
                                ],
                            },
                            group("other-lunch", "12:00", "13:00"),
                            {
                                ...group("222-r1", "13:00", "13:30"),
                                childActivities: [
                                    group("222-r1-g1", "13:00", "13:30"),
                                ],
                            },
                        ],
                    },
                ],
            },
        ],
    },
} as unknown as WCIF;

const room = (currentGroupIds: string[]): Room => ({
    id: "room-1",
    name: "Main hall",
    color: "#ff0000",
    currentGroupIds,
});

const at = (time: string) => new Date(`2026-12-13T${time}:00Z`);

describe("roomNowNext", () => {
    it("gives the next group, as late as the room runs", () => {
        // Group 1 should have ended at 09:30: the room is 10 min behind
        const { current, next } = roomNowNext(
            wcif,
            room(["333-r1-g1"]),
            at("09:40")
        );
        expect(current).toEqual(["333-r1-g1"]);
        expect(next).toEqual({
            groupId: "333-r1-g2",
            startTime: "2026-12-13T09:30:00Z",
            estimatedStart: "2026-12-13T09:40:00.000Z",
        });
    });

    it("skips breaks and finds the next group in another round", () => {
        expect(
            roomNowNext(wcif, room(["333-r1-g2"]), at("09:45")).next?.groupId
        ).toBe("222-r1-g1");
    });

    it("with nothing running, takes the room's next group by the clock", () => {
        const { current, next } = roomNowNext(wcif, room([]), at("11:00"));
        expect(current).toEqual([]);
        expect(next?.groupId).toBe("222-r1-g1");
        expect(next?.estimatedStart).toBe("2026-12-13T13:00:00.000Z");
    });

    it("has no next group after the last one", () => {
        expect(
            roomNowNext(wcif, room(["222-r1-g1"]), at("13:10")).next
        ).toBeNull();
    });
});

describe("restOfToday", () => {
    it("lists what hasn't ended, marking what runs, by name", () => {
        const twoDays = structuredClone(wcif);
        const venue = twoDays.schedule.venues[0];
        venue.timezone = "Europe/Warsaw";
        // Still the 13th in UTC, already the 14th in Warsaw.
        venue.rooms[0].activities.push({
            ...venue.rooms[0].activities[1],
            id: 42,
            name: "Midnight break",
            startTime: "2026-12-13T23:15:00Z",
            endTime: "2026-12-13T23:45:00Z",
        });
        const items = restOfToday(twoDays, [room(["333-r1-g2"])], at("09:45"));
        expect(items.map((i) => [i.name, i.isRunning])).toEqual([
            ["3x3x3 Cube, Round 1", true],
            ["other-lunch", false],
            ["2x2x2 Cube, Round 1", false],
        ]);
    });

    it("marks a break running while it's on, and keeps to the rooms given", () => {
        const items = restOfToday(wcif, [room([])], at("12:30"));
        expect(items[0]).toMatchObject({ isRunning: true });
        expect(
            restOfToday(wcif, [room([])], at("12:30"), ["Side room"])
        ).toEqual([]);
    });
});

describe("missingCount", () => {
    it("adds up everyone missing", () => {
        expect(missingCount(undefined)).toBe(0);
        expect(
            missingCount([
                {
                    roomId: "r",
                    roomName: "Main hall",
                    roomColor: "#000",
                    groupId: "333-r1-g1",
                    roles: [
                        {
                            role: "judges",
                            total: 3,
                            missing: [{ name: "Ada", station: "S1" }],
                        },
                        {
                            role: "runners",
                            total: 1,
                            missing: [{ name: "Ben", station: null }],
                        },
                    ],
                },
                {
                    roomId: "s",
                    roomName: "Side hall",
                    roomColor: "#fff",
                    groupId: "333-r1-g2",
                    roles: [
                        {
                            role: "judges",
                            total: 2,
                            missing: [
                                { name: "Caro", station: "S2" },
                                { name: "Dax", station: "S3" },
                            ],
                        },
                        { role: "runners", total: 1, missing: [] },
                    ],
                },
            ])
        ).toBe(4);
    });
});
