import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GroupAnnouncement, ManualAnnouncement } from "@/lib/announcements";

import { useAnnouncements } from "./useAnnouncements";

const handlers: Record<string, (data: unknown) => void> = {};
let active: ManualAnnouncement[] = [];

vi.mock("@/hooks/useSocketEvents", () => ({
    useSocketEvents: (events: Record<string, (data: unknown) => void>) =>
        Object.assign(handlers, events),
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@tanstack/react-query")>()),
    useQuery: () => ({ data: active, dataUpdatedAt: 0 }),
}));
const playChime = vi.fn();
vi.mock("@/lib/chime", () => ({
    allowSound: async () => true,
    isSoundAllowed: () => true,
    playChime: (volume: number) => playChime(volume),
    playSoftTone: vi.fn(),
}));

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

const groupCard: GroupAnnouncement = {
    id: "g1",
    kind: "groupStarted",
    roomId: "main",
    roomName: "Main hall",
    roomColor: "#16a34a",
    groupId: "333-r1-g3",
    competitors: [],
    next: null,
    durationMs: 20_000,
    createdAt: "2026-12-13T12:01:00Z",
};

const render = () =>
    renderHook(() =>
        useAnnouncements({
            screenId: "tv-stage",
            roomId: "main",
            rooms: [],
            sound: true,
        })
    );

describe("useAnnouncements, organisers' messages (SPEC-022)", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        active = [];
        playChime.mockClear();
    });

    it("shows a message that was up before the screen started, without a chime", () => {
        active = [message()];
        const { result } = render();

        expect(result.current.announcement?.id).toBe("m1");
        expect(playChime).not.toHaveBeenCalled();
    });

    it("chimes once for a new message, and not again after a group card", () => {
        const { result } = render();
        act(() => handlers.announcement(message()));
        expect(result.current.announcement?.id).toBe("m1");
        expect(playChime).toHaveBeenCalledTimes(1);

        // A group starting covers the message, then it comes back quietly
        act(() => handlers.announcement(groupCard));
        expect(result.current.announcement?.id).toBe("g1");
        act(() => {
            vi.advanceTimersByTime(20_500);
        });
        expect(result.current.announcement?.id).toBe("m1");
        // Once for the message, once for the group card
        expect(playChime).toHaveBeenCalledTimes(2);
    });

    it("takes a message down when it is cleared", () => {
        active = [message()];
        const { result } = render();

        act(() => handlers.announcementCleared({ id: "m1" }));

        expect(result.current.announcement).toBeNull();
    });

    it("ignores a message for other screens", () => {
        const { result } = render();

        act(() =>
            handlers.announcement(message({ screenIds: ["tv-entrance"] }))
        );

        expect(result.current.announcement).toBeNull();
    });
});
