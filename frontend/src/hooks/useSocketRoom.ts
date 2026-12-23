import { QueryKey, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { socket } from "@/socket";

interface SocketRoomOptions {
    /** Sent with the join and leave events, e.g. `{ roundId }` */
    params?: Record<string, string>;
    /** Server events, and the query each one makes out of date */
    invalidateOn?: Record<string, QueryKey>;
}

// How many mounted callers are in each room, by room and params: the room is
// left only when the last of them unmounts, so two parts of a page (say,
// two screen previews) can share one
const members = new Map<string, number>();

/**
 * Keeps the page in a socket.io room while it's mounted. `room` names the
 * `join…` and `leave…` events (`"Results"` sends `joinResults`); null joins
 * nothing. The room is joined again on every reconnect, because a new
 * connection starts outside it, and its listeners always come off on unmount.
 * Callers in the same room share it: it is left when the last one unmounts.
 */
export const useSocketRoom = (
    room: string | null,
    { params, invalidateOn = {} }: SocketRoomOptions = {}
) => {
    const queryClient = useQueryClient();
    // Compared by value, so callers can pass object literals
    const paramsJson = JSON.stringify(params ?? null);
    const invalidateOnJson = JSON.stringify(invalidateOn);

    useEffect(() => {
        if (!room) return;
        const roomParams = JSON.parse(paramsJson) ?? undefined;
        const invalidations = Object.entries(
            JSON.parse(invalidateOnJson) as Record<string, QueryKey>
        ).map(([event, queryKey]) => ({
            event,
            handler: () => void queryClient.invalidateQueries({ queryKey }),
        }));

        // A room without params is joined with no payload, as before
        const join = () =>
            roomParams === undefined
                ? socket.emit(`join${room}`)
                : socket.emit(`join${room}`, roomParams);
        // Emits sent while disconnected are buffered and replayed, which
        // would join twice: wait for the connect handler instead
        const key = `${room}:${paramsJson}`;
        const before = members.get(key) ?? 0;
        members.set(key, before + 1);
        if (socket.connected && before === 0) join();
        socket.on("connect", join);
        invalidations.forEach(({ event, handler }) =>
            socket.on(event, handler)
        );
        return () => {
            socket.off("connect", join);
            invalidations.forEach(({ event, handler }) =>
                socket.off(event, handler)
            );
            const left = (members.get(key) ?? 1) - 1;
            if (left > 0) {
                members.set(key, left);
                return;
            }
            members.delete(key);
            // A closed connection is in no room, and a buffered leave would
            // reach the next connection and race with its join
            if (!socket.connected) return;
            if (roomParams === undefined) socket.emit(`leave${room}`);
            else socket.emit(`leave${room}`, roomParams);
        };
    }, [room, paramsJson, invalidateOnJson, queryClient]);
};
