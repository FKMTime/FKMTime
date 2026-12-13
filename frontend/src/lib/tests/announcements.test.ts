import { describe, expect, it } from "vitest";

import {
    ANNOUNCEMENT_MS,
    currentAnnouncement,
    enqueueAnnouncement,
    GroupAnnouncement,
    isForScreen,
    isStale,
    nameColumns,
    NEXT_GROUP_GAP_MS,
    pruneAnnouncements,
} from "@/lib/announcements";

const announcement = (
    overrides: Partial<GroupAnnouncement> = {}
): GroupAnnouncement => ({
    id: "a1",
    kind: "groupStarted",
    roomId: "main",
    roomName: "Main hall",
    roomColor: "#16a34a",
    groupId: "333-r1-g3",
    competitors: [],
    next: null,
    createdAt: "2026-12-13T14:02:00Z",
    ...overrides,
});

describe("group announcements (SPEC-022)", () => {
    it("shows a card right away for 20 seconds", () => {
        const queue = enqueueAnnouncement([], announcement(), 1000);

        expect(currentAnnouncement(queue, 1000)?.announcement.id).toBe("a1");
        expect(
            currentAnnouncement(queue, 1000 + ANNOUNCEMENT_MS - 1)
        ).not.toBeNull();
        expect(currentAnnouncement(queue, 1000 + ANNOUNCEMENT_MS)).toBeNull();
    });

    it("shows the next group a few seconds after the Now card", () => {
        let queue = enqueueAnnouncement([], announcement(), 0);
        queue = enqueueAnnouncement(
            queue,
            announcement({ id: "a2", kind: "groupNext", groupId: "333-r1-g4" }),
            0
        );

        const gapStart = ANNOUNCEMENT_MS;
        expect(currentAnnouncement(queue, gapStart)).toBeNull();
        expect(
            currentAnnouncement(queue, gapStart + NEXT_GROUP_GAP_MS)
                ?.announcement.id
        ).toBe("a2");
    });

    it("queues a second room's card after the first", () => {
        let queue = enqueueAnnouncement([], announcement(), 0);
        queue = enqueueAnnouncement(
            queue,
            announcement({ id: "b1", roomId: "side" }),
            5000
        );

        expect(currentAnnouncement(queue, 5000)?.announcement.id).toBe("a1");
        expect(
            currentAnnouncement(queue, ANNOUNCEMENT_MS)?.announcement.id
        ).toBe("b1");
    });

    it("ignores a card it already has", () => {
        const queue = enqueueAnnouncement([], announcement(), 0);
        expect(enqueueAnnouncement(queue, announcement(), 10)).toBe(queue);
    });

    it("drops cards once they are over", () => {
        const queue = enqueueAnnouncement([], announcement(), 0);
        expect(pruneAnnouncements(queue, 10)).toBe(queue);
        expect(pruneAnnouncements(queue, ANNOUNCEMENT_MS)).toEqual([]);
    });

    it("shows a room's cards on its own screens and on screens for every room", () => {
        expect(isForScreen({ roomId: "main" }, null)).toBe(true);
        expect(isForScreen({ roomId: "main" }, "main")).toBe(true);
        expect(isForScreen({ roomId: "main" }, "side")).toBe(false);
    });

    it("skips starting soon once that group is running", () => {
        const next = announcement({ kind: "groupNext", groupId: "333-r1-g4" });
        const rooms = [{ id: "main", currentGroupIds: ["333-r1-g4"] }];

        expect(isStale(next, rooms)).toBe(true);
        expect(isStale(next, [{ id: "main", currentGroupIds: [] }])).toBe(
            false
        );
        expect(isStale(announcement({ groupId: "333-r1-g4" }), rooms)).toBe(
            false
        );
    });

    it("uses more columns for more names", () => {
        expect(nameColumns(6)).toBe(2);
        expect(nameColumns(20)).toBe(3);
        expect(nameColumns(40)).toBe(4);
    });
});
