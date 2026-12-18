import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { GroupAnnouncement, ManualAnnouncement } from "@/lib/announcements";

import AnnouncementCard, { WAITING_AREA_INSTRUCTION } from "./AnnouncementCard";

const now = new Date(2026, 11, 13, 14, 2);

const announcement = (
    overrides: Partial<GroupAnnouncement> = {}
): GroupAnnouncement => ({
    id: "a1",
    kind: "groupStarted",
    roomId: "main",
    roomName: "Main hall",
    roomColor: "#16a34a",
    groupId: "333-r1-g3",
    competitors: ["Jarek Brimwell", "Selma Ostrander"],
    next: {
        groupId: "333-r1-g4",
        startTime: new Date(2026, 11, 13, 14, 15).toISOString(),
        estimatedStart: new Date(2026, 11, 13, 14, 20).toISOString(),
    },
    createdAt: now.toISOString(),
    ...overrides,
});

describe("AnnouncementCard (SPEC-022)", () => {
    beforeEach(() => {
        localStorage.setItem(
            "fkmtime-events",
            JSON.stringify([
                { id: "333", name: "3x3x3 Cube", shortName: "3x3" },
            ])
        );
    });

    it("names the room, the group and its competitors", () => {
        render(<AnnouncementCard announcement={announcement()} now={now} />);

        expect(screen.getByText("Now in Main hall")).toBeTruthy();
        expect(screen.getByText("3x3x3 Cube, Round 1, Group 3")).toBeTruthy();
        expect(screen.getByText("Jarek Brimwell")).toBeTruthy();
        expect(screen.getByText("Selma Ostrander")).toBeTruthy();
        // When the next group should start, given this one's delay
        expect(screen.getByText(/Next: group 4 at about 14:20/)).toBeTruthy();
    });

    it("points to the list at the door past 40 names", () => {
        const competitors = Array.from(
            { length: 41 },
            (_, i) => `Competitor ${i}`
        );
        render(
            <AnnouncementCard
                announcement={announcement({ competitors })}
                now={now}
            />
        );

        expect(
            screen.getByText(/Competitors in group 3: see the list at the door/)
        ).toBeTruthy();
        expect(screen.queryByText("Competitor 0")).toBeNull();
    });

    it("calls the next group to the waiting area, without names", () => {
        render(
            <AnnouncementCard
                announcement={announcement({
                    kind: "groupNext",
                    groupId: "333-r1-g4",
                    competitors: [],
                    next: null,
                })}
                now={now}
            />
        );

        expect(screen.getByText("3x3x3 Cube, Round 1")).toBeTruthy();
        expect(screen.getByText("Group 4")).toBeTruthy();
        expect(screen.getByText("is starting soon")).toBeTruthy();
        expect(screen.getByText(WAITING_AREA_INSTRUCTION)).toBeTruthy();
    });

    it("sends the next group where the organisers said", () => {
        render(
            <AnnouncementCard
                announcement={announcement({
                    kind: "groupNext",
                    groupId: "333-r1-g4",
                    competitors: [],
                    next: null,
                    instruction: "Wait by the blue door, please.",
                })}
                now={now}
            />
        );

        expect(screen.getByText("Wait by the blue door, please.")).toBeTruthy();
    });

    it("shows an organiser's message with its subtitle", () => {
        const lunch: ManualAnnouncement = {
            id: "m1",
            kind: "manual",
            roomId: null,
            title: "Lunch break",
            subtitle: "We start again at 13:30",
            chime: true,
            screenIds: [],
            showUntil: null,
            createdAt: now.toISOString(),
        };
        render(<AnnouncementCard announcement={lunch} now={now} />);

        expect(screen.getByRole("alert", { name: "Lunch break" })).toBeTruthy();
        expect(screen.getByText("We start again at 13:30")).toBeTruthy();
        expect(screen.getByText("14:02")).toBeTruthy();
    });
});
