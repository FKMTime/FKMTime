import { describe, expect, it } from "vitest";

import {
    ANNOUNCEMENT_MS,
    currentAnnouncement,
    currentMessage,
    describeTarget,
    enqueueAnnouncement,
    GroupAnnouncement,
    isForScreen,
    isMessageForScreen,
    isStale,
    ManualAnnouncement,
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

describe("group card length (SPEC-022)", () => {
    it("keeps a card up as long as the competition set", () => {
        const queue = enqueueAnnouncement(
            [],
            announcement({ durationMs: 45_000 }),
            0
        );

        expect(currentAnnouncement(queue, 44_999)).not.toBeNull();
        expect(currentAnnouncement(queue, 45_000)).toBeNull();
    });
});

const message = (
    overrides: Partial<ManualAnnouncement> = {}
): ManualAnnouncement => ({
    id: "m1",
    kind: "manual",
    roomId: null,
    title: "Lunch break",
    subtitle: null,
    chime: true,
    screenIds: [],
    showUntil: null,
    createdAt: "2026-12-13T12:00:00Z",
    ...overrides,
});

describe("organisers' messages (SPEC-022)", () => {
    const stage = { id: "tv-stage", roomId: "main" };
    const entrance = { id: "tv-entrance", roomId: null };

    it("goes to every screen unless it names a room or screens", () => {
        expect(isMessageForScreen(message(), stage)).toBe(true);
        expect(isMessageForScreen(message(), { id: null, roomId: null })).toBe(
            true
        );
    });

    it("goes to a room's screens and the screens for all rooms", () => {
        const forSide = message({ roomId: "side" });

        expect(isMessageForScreen(forSide, stage)).toBe(false);
        expect(isMessageForScreen(forSide, entrance)).toBe(true);
        expect(
            isMessageForScreen(forSide, { id: "tv-side", roomId: "side" })
        ).toBe(true);
    });

    it("goes only to the screens it names, never to a public TV", () => {
        const chosen = message({ screenIds: ["tv-entrance"] });

        expect(isMessageForScreen(chosen, entrance)).toBe(true);
        expect(isMessageForScreen(chosen, stage)).toBe(false);
        expect(isMessageForScreen(chosen, { id: null, roomId: null })).toBe(
            false
        );
    });

    it("shows the newest message still up", () => {
        const now = Date.parse("2026-12-13T12:30:00Z");
        const lunch = message();
        const awards = message({
            id: "m2",
            title: "Awards ceremony",
            createdAt: "2026-12-13T12:20:00Z",
        });
        const ended = message({
            id: "m3",
            createdAt: "2026-12-13T12:25:00Z",
            showUntil: "2026-12-13T12:26:00Z",
        });

        expect(currentMessage([lunch, awards, ended], now)?.id).toBe("m2");
        expect(currentMessage([lunch, ended], now)?.id).toBe("m1");
        expect(currentMessage([ended], now)).toBeNull();
    });

    it("says where a message shows, by names", () => {
        const rooms = [{ id: "main", name: "Main hall" }];
        const screens = [
            { id: "tv-stage", name: "TV by the stage" },
            { id: "tv-entrance", name: "Entrance" },
        ];

        expect(describeTarget(message(), rooms, screens)).toBe("Every screen");
        expect(
            describeTarget(message({ roomId: "main" }), rooms, screens)
        ).toBe("Screens in Main hall");
        expect(
            describeTarget(
                message({ screenIds: ["tv-stage", "tv-entrance"] }),
                rooms,
                screens
            )
        ).toBe("TV by the stage, Entrance");
    });
});
