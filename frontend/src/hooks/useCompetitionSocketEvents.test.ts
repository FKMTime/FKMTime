import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useCompetitionSocketEvents } from "./useCompetitionSocketEvents";

type Listener = (data: unknown) => void;

const createSocket = () => {
    const listeners = new Map<string, Set<Listener>>();
    return {
        connected: true,
        emit: vi.fn(),
        on: vi.fn((event: string, listener: Listener) => {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event)!.add(listener);
        }),
        off: vi.fn((event: string, listener: Listener) => {
            listeners.get(event)?.delete(listener);
        }),
        /** Pretends the server sent an event */
        receive: (event: string, data: unknown) =>
            listeners.get(event)?.forEach((listener) => listener(data)),
        listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
    };
};

describe("useCompetitionSocketEvents", () => {
    let socket: ReturnType<typeof createSocket>;
    const emitted = () => socket.emit.mock.calls.map(([event]) => event);
    const render = (initialUserId: string | undefined) =>
        renderHook(
            ({ userId }) =>
                useCompetitionSocketEvents(socket as never, userId, {
                    onNewIncident: vi.fn(),
                    onGroupShouldBeChanged: vi.fn(),
                }),
            { initialProps: { userId: initialUserId } }
        );

    beforeEach(() => {
        socket = createSocket();
    });

    it("joins the incidents and competition rooms", () => {
        render("user-1");
        expect(emitted()).toEqual(["joinIncidents", "joinCompetition"]);
    });

    it("does not leave and re-join the rooms when the shell re-renders", () => {
        const { rerender } = render("user-1");
        rerender({ userId: "user-1" });
        rerender({ userId: "user-1" });

        expect(emitted()).toEqual(["joinIncidents", "joinCompetition"]);
        expect(socket.listenerCount("newIncident")).toBe(1);
    });

    it("joins again after a reconnect without leaving first", () => {
        render("user-1");
        socket.receive("connect", undefined);

        expect(emitted()).toEqual([
            "joinIncidents",
            "joinCompetition",
            "joinIncidents",
            "joinCompetition",
        ]);
    });

    it("leaves the rooms and stops listening on unmount", () => {
        const { unmount } = render("user-1");
        unmount();

        expect(emitted().slice(-2)).toEqual([
            "leaveIncidents",
            "leaveCompetition",
        ]);
        expect(socket.listenerCount("newIncident")).toBe(0);
        expect(socket.listenerCount("groupShouldBeChanged")).toBe(0);
    });

    it("sends no leave once the connection is closed", () => {
        const { unmount } = render("user-1");
        socket.connected = false;
        unmount();

        expect(emitted()).toEqual(["joinIncidents", "joinCompetition"]);
    });

    it("passes events to the latest handlers", () => {
        const first = vi.fn();
        const latest = vi.fn();
        const { rerender } = renderHook(
            ({ onNewIncident }) =>
                useCompetitionSocketEvents(socket as never, "user-1", {
                    onNewIncident,
                    onGroupShouldBeChanged: vi.fn(),
                }),
            { initialProps: { onNewIncident: first } }
        );
        rerender({ onNewIncident: latest });

        const incident = { id: "a1", competitorName: "C", deviceName: "D" };
        socket.receive("newIncident", incident);

        expect(first).not.toHaveBeenCalled();
        expect(latest).toHaveBeenCalledWith(incident);
    });

    it("waits for the connection instead of joining twice", () => {
        socket.connected = false;
        render("user-1");
        expect(emitted()).toEqual([]);

        socket.receive("connect", undefined);

        expect(emitted()).toEqual(["joinIncidents", "joinCompetition"]);
    });

    it("does nothing while signed out", () => {
        render(undefined);
        expect(socket.emit).not.toHaveBeenCalled();
        expect(socket.on).not.toHaveBeenCalled();
    });

    it("passes a WCA scoretaking switch to its handler", () => {
        const onScoretakingSoftwareChanged = vi.fn();
        renderHook(() =>
            useCompetitionSocketEvents(socket as never, "user-1", {
                onNewIncident: vi.fn(),
                onGroupShouldBeChanged: vi.fn(),
                onScoretakingSoftwareChanged,
            })
        );

        socket.receive("scoretakingSoftwareChanged", {
            officialResultsDestination: "WCA_LIVE",
        });

        expect(onScoretakingSoftwareChanged).toHaveBeenCalledWith({
            officialResultsDestination: "WCA_LIVE",
        });
    });
});
