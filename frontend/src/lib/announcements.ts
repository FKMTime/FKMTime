/**
 * Group announcements on the venue screens (SPEC-022): when a room starts a
 * group, a "Now" card with its competitors, then a "starting soon" card for
 * the next group in that room
 */
export interface GroupAnnouncement {
    id: string;
    kind: "groupStarted" | "groupNext";
    roomId: string;
    roomName: string;
    roomColor: string;
    groupId: string;
    /** Competitors in the group, by last name; empty for "starting soon" */
    competitors: string[];
    /** The group after this one in the room, and when it should start */
    next: { groupId: string; startTime: string; estimatedStart: string } | null;
    createdAt: string;
}

/** How long a card stays over the slides */
export const ANNOUNCEMENT_MS = 20_000;

/** The pause after the "Now" card before the "starting soon" one */
export const NEXT_GROUP_GAP_MS = 3_000;

/** Past this many names, the card points to the list at the door instead */
export const MAX_ANNOUNCED_NAMES = 40;

export interface QueuedAnnouncement {
    announcement: GroupAnnouncement;
    showAt: number;
    hideAt: number;
}

/**
 * Adds a card after the ones already waiting, so two rooms starting at once
 * get a card each, one after the other. "Starting soon" waits a few seconds
 * after the card before it, so the two never run together. A card that is
 * already queued is ignored.
 */
export const enqueueAnnouncement = (
    queue: QueuedAnnouncement[],
    announcement: GroupAnnouncement,
    now: number
): QueuedAnnouncement[] => {
    if (queue.some((item) => item.announcement.id === announcement.id)) {
        return queue;
    }
    const last = queue.at(-1);
    const gap = announcement.kind === "groupNext" ? NEXT_GROUP_GAP_MS : 0;
    const showAt = Math.max(now, last ? last.hideAt + gap : now);
    return [
        ...queue,
        { announcement, showAt, hideAt: showAt + ANNOUNCEMENT_MS },
    ];
};

/** The card up at this moment, if any */
export const currentAnnouncement = (queue: QueuedAnnouncement[], now: number) =>
    queue.find((item) => item.showAt <= now && now < item.hideAt) ?? null;

/** The cards still to come or on screen */
export const pruneAnnouncements = (
    queue: QueuedAnnouncement[],
    now: number
) => {
    const kept = queue.filter((item) => item.hideAt > now);
    return kept.length === queue.length ? queue : kept;
};

/**
 * Whether a screen shows the card: a screen for one room only its room's,
 * a screen for all rooms every one
 */
export const isForScreen = (
    announcement: Pick<GroupAnnouncement, "roomId">,
    roomId: string | null
) => roomId === null || announcement.roomId === roomId;

/**
 * A "starting soon" card is out of date once its group is running: the
 * room's own "Now" card says so instead
 */
export const isStale = (
    announcement: Pick<GroupAnnouncement, "kind" | "roomId" | "groupId">,
    rooms: { id: string; currentGroupIds: string[] }[]
) =>
    announcement.kind === "groupNext" &&
    rooms.some(
        (room) =>
            room.id === announcement.roomId &&
            room.currentGroupIds.includes(announcement.groupId)
    );

/** "333-r1-g4" → 4 */
export const groupNumber = (groupId: string) =>
    Number(groupId.split("-g")[1] ?? 0);

/** Columns for the names on the "Now" card, so they stay large */
export const nameColumns = (count: number) =>
    count <= 8 ? 2 : count <= 24 ? 3 : 4;
