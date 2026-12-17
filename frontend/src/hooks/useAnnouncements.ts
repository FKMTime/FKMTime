import { useEffect, useRef, useState } from "react";

import { useSocketEvents } from "@/hooks/useSocketEvents";
import {
    currentAnnouncement,
    enqueueAnnouncement,
    GroupAnnouncement,
    isForScreen,
    isStale,
    pruneAnnouncements,
    QueuedAnnouncement,
} from "@/lib/announcements";
import {
    allowSound,
    isSoundAllowed,
    playChime,
    playSoftTone,
} from "@/lib/chime";

const TICK_MS = 500;

interface UseAnnouncementsOptions {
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

/**
 * The group announcement a screen shows now (SPEC-022), from the
 * `announcement` events of the live solving room, which the screen must
 * keep joined. Cards queue up, so two rooms starting at once get one each.
 */
export const useAnnouncements = ({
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

    useSocketEvents({
        announcement: (data) => {
            const announcement = data as GroupAnnouncement;
            if (!enabled || !isForScreen(announcement, roomId)) return;
            const at = Date.now();
            setNow(at);
            setQueue((current) =>
                enqueueAnnouncement(
                    pruneAnnouncements(current, at),
                    announcement,
                    at
                )
            );
        },
    });

    const hasCards = queue.length > 0;
    useEffect(() => {
        if (!hasCards) return;
        const tick = setInterval(() => {
            const at = Date.now();
            setNow(at);
            setQueue((current) => pruneAnnouncements(current, at));
        }, TICK_MS);
        return () => clearInterval(tick);
    }, [hasCards]);

    const shown = currentAnnouncement(queue, now)?.announcement ?? null;
    const announcement =
        enabled && shown && !isStale(shown, rooms) ? shown : null;

    // A new volume applies from the next card, without replaying this one
    const volumeRef = useRef(volume);
    useEffect(() => {
        volumeRef.current = volume;
    }, [volume]);

    const shownId = announcement?.id;
    const shownKind = announcement?.kind;
    useEffect(() => {
        if (!shownId || !sound) return;
        if (shownKind === "groupStarted") playChime(volumeRef.current);
        else playSoftTone(volumeRef.current);
    }, [shownId, shownKind, sound]);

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
