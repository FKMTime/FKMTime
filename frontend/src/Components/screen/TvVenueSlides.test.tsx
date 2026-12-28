import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MissingInGroup } from "@/lib/venueSlides";

import {
    TvNowNextSlide,
    TvScheduleSlide,
    TvVolunteersSlide,
} from "./TvVenueSlides";

const room = {
    id: "room-1",
    name: "Main hall",
    color: "#ff0000",
    currentGroupIds: ["333-r1-g3"],
};

const missing: MissingInGroup = {
    roomId: "room-1",
    roomName: "Main hall",
    roomColor: "#ff0000",
    groupId: "333-r1-g3",
    roles: [
        {
            role: "judges",
            total: 4,
            missing: [{ name: "Ivo Marlenko", station: "Station 7" }],
        },
        { role: "scramblers", total: 2, missing: [] },
        { role: "runners", total: 0, missing: [] },
    ],
};

describe("TvNowNextSlide", () => {
    it("names the group running and the next one with its time", () => {
        render(
            <TvNowNextSlide
                rooms={[
                    {
                        room,
                        current: ["333-r1-g3"],
                        next: {
                            groupId: "333-r1-g4",
                            startTime: new Date(
                                2026,
                                11,
                                13,
                                14,
                                10
                            ).toISOString(),
                            estimatedStart: new Date(
                                2026,
                                11,
                                13,
                                14,
                                20
                            ).toISOString(),
                        },
                    },
                ]}
            />
        );
        expect(screen.getByText("3x3x3 Cube, Round 1, Group 3")).not.toBeNull();
        expect(screen.getByText("3x3x3 Cube, Round 1, Group 4")).not.toBeNull();
        expect(screen.getByText("about 14:20")).not.toBeNull();
    });
});

describe("TvVolunteersSlide", () => {
    it("lists who is missing per job, with the judge's station", () => {
        render(<TvVolunteersSlide groups={[missing]} />);
        expect(screen.getByText("Ivo Marlenko")).not.toBeNull();
        expect(screen.getByText("Station 7")).not.toBeNull();
        expect(screen.getByText("1 of 4 missing")).not.toBeNull();
        expect(screen.getByText("0 of 2 missing")).not.toBeNull();
        // Nobody had the job: no column
        expect(screen.queryByText("Runners")).toBeNull();
        expect(screen.getByText(/please come to the room/)).not.toBeNull();
    });

    it("says so when everyone is here", () => {
        render(
            <TvVolunteersSlide
                groups={[
                    {
                        ...missing,
                        roles: missing.roles.map((r) => ({
                            ...r,
                            missing: [],
                        })),
                    },
                ]}
            />
        );
        expect(screen.getByText("All volunteers are here")).not.toBeNull();
    });
});

describe("TvScheduleSlide", () => {
    it("highlights what runs now", () => {
        render(
            <TvScheduleSlide
                showRooms={false}
                items={[
                    {
                        id: "a",
                        name: "3x3x3 Cube, Round 1",
                        roomName: "Main hall",
                        roomColor: "#ff0000",
                        startTime: "2026-12-13T09:00:00Z",
                        endTime: "2026-12-13T10:00:00Z",
                        timezone: "UTC",
                        isRunning: true,
                    },
                    {
                        id: "b",
                        name: "Lunch",
                        roomName: "Main hall",
                        roomColor: "#ff0000",
                        startTime: "2026-12-13T12:00:00Z",
                        endTime: "2026-12-13T13:00:00Z",
                        timezone: "UTC",
                        isRunning: false,
                    },
                ]}
            />
        );
        const current = document.querySelector("[aria-current]");
        expect(current?.textContent).toContain("3x3x3 Cube, Round 1");
        expect(current?.textContent).toContain("09:00–10:00");
        expect(screen.getByText("Lunch")).not.toBeNull();
    });
});
