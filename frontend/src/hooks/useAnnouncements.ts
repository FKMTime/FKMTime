import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { useSocketEvents } from "@/hooks/useSocketEvents";
import {
    Announcement,
    announcementsQuery,
    currentAnnouncement,
    currentMessage,
    enqueueAnnouncement,
    GroupAnnouncement,
    isForScreen,
    isMessageForScreen,
    isMessageUp,
    isStale,
    ManualAnnouncement,
    pruneAnnouncements,
    QueuedAnnouncement,
} from "@/lib/announcements";
import {
    allowSound,
    isSoundAllowed,
    playChime,
    playSoftTone,
} from "@/lib/chime";
import { toQueryOptions } from "@/lib/queryCache";

const TICK_MS = 500;

interface UseAnnouncementsOptions {
    /** The screen's own id; null for a public TV, which no message names */
    screenId?: string | null;
    /** The screen's room, or null for every room */
    roomId: string | null;
    rooms: { id: string; currentGroupIds: string[] }[];
    /** Chime when a card comes up */
    sound: boolean;
    /** 0–100 */
    volume?: number;
    /** Off: no cards at all, for a screen that only shows its program */
    enabled?: boolean;
}

interface ReceivedMessage {
    message: ManualAnnouncement;
    receivedAt: number;
}

/**
 * The announcement a screen shows now (SPEC-022), from the `announcement`
 * events of the live solving room, which the screen must keep joined.
 * Group cards queue up, so two rooms starting at once get one each, and
 * show over an organiser's message, which comes back after them. Messages
 * still up when the screen starts or reconnects come from the server.
 */
export const useAnnouncements = ({
    screenId = null,
    roomId,
    rooms,
    sound,
    volume = 100,
    enabled = true,
}: UseAnnouncementsOptions) => {
    const [queue, setQueue] = useState<QueuedAnnouncement[]>([]);
    const [now, setNow] = useState(() => Date.now());
    const [soundAllowed, setSoundAllowed] = useState(
        () => !sound || isSoundAllowed()
    );
    const { data: active, dataUpdatedAt } = useQuery({
        ...toQueryOptions(announcementsQuery),
        enabled,
    });
    const [received, setReceived] = useState<ReceivedMessage[]>([]);
    const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());

    useSocketEvents({
        announcement: (data) => {
            const announcement = data as Announcement;
            if (!enabled) return;
            const at = Date.now();
            setNow(at);
            if (announcement.kind === "manual") {
                setReceived((current) => [
                    ...current.filter(
                        (item) => item.message.id !== announcement.id
                    ),
                    { message: announcement, receivedAt: at },
                ]);
                return;
            }
            if (!isForScreen(announcement, roomId)) return;
            setQueue((current) =>
                enqueueAnnouncement(
                    pruneAnnouncements(current, at),
                    announcement,
                    at
                )
            );
        },
        announcementCleared: (data) => {
            const { id } = data as { id: string };
            setCleared((current) => new Set(current).add(id));
        },
    });

    // The server's list has everything up to its fetch; what came over the
    // socket since is added on top
    const messages = useMemo(() => {
        const byId = new Map<string, ManualAnnouncement>();
        for (const message of active ?? []) byId.set(message.id, message);
        for (const item of received) {
            if (item.receivedAt > dataUpdatedAt) {
                byId.set(item.message.id, item.message);
            }
        }
        return [...byId.values()].filter(
            (message) =>
                !cleared.has(message.id) &&
                isMessageForScreen(message, { id: screenId, roomId })
        );
    }, [active, dataUpdatedAt, received, cleared, screenId, roomId]);

    const hasCards = queue.length > 0;
    const hasTimedMessage = messages.some(
        (message) => message.showUntil !== null && isMessageUp(message, now)
    );
    useEffect(() => {
        if (!hasCards && !hasTimedMessage) return;
        const tick = setInterval(() => {
            const at = Date.now();
            setNow(at);
            setQueue((current) => pruneAnnouncements(current, at));
        }, TICK_MS);
        return () => clearInterval(tick);
    }, [hasCards, hasTimedMessage]);

    const card = currentAnnouncement(queue, now)?.announcement ?? null;
    const groupCard: GroupAnnouncement | null =
        card && !isStale(card, rooms) ? card : null;
    const message = currentMessage(messages, now);
    const announcement: Announcement | null = !enabled
        ? null
        : (groupCard ?? message);

    // A new volume applies from the next card, without replaying this one
    const volumeRef = useRef(volume);
    useEffect(() => {
        volumeRef.current = volume;
    }, [volume]);

    // Each card chimes once: not again when a message comes back after a
    // group card, nor for one that was already up when the screen started
    const chimed = useRef(new Set<string>());
    const liveIds = useMemo(
        () => new Set(received.map((item) => item.message.id)),
        [received]
    );
    const shownId = announcement?.id;
    const tone =
        !announcement ||
        (announcement.kind === "manual" &&
            (!announcement.chime || !liveIds.has(announcement.id)))
            ? null
            : announcement.kind === "groupNext"
              ? "soft"
              : "chime";
    useEffect(() => {
        if (!shownId || !tone || !sound || chimed.current.has(shownId)) return;
        chimed.current.add(shownId);
        if (tone === "chime") playChime(volumeRef.current);
        else playSoftTone(volumeRef.current);
    }, [shownId, tone, sound]);

    // Any click or key press on the screen lets the browser play sound
    useEffect(() => {
        if (!sound || soundAllowed) return;
        const allow = () =>
            void allowSound().then((allowed) => setSoundAllowed(allowed));
        window.addEventListener("pointerdown", allow);
        window.addEventListener("keydown", allow);
        return () => {
            window.removeEventListener("pointerdown", allow);
            window.removeEventListener("keydown", allow);
        };
    }, [sound, soundAllowed]);

    return {
        announcement,
        /** Sound is on, but the browser is waiting for a click to play it */
        soundBlocked: sound && !soundAllowed,
    };
};
