import { backendQuery } from "./request";
import { send } from "./screens";

/**
 * Announcements on the venue screens (SPEC-022): when a room starts a
 * group, a "Now" card with its competitors, then a "starting soon" card for
 * the next group in that room; and messages an organiser puts up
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
    /** How long the card stays up; the default when the server didn't say */
    durationMs?: number;
    /** Where "starting soon" sends people */
    instruction?: string | null;
    createdAt: string;
}

/** A message an organiser put up, until its time runs out or it's cleared */
export interface ManualAnnouncement {
    id: string;
    kind: "manual";
    /** Null: every room */
    roomId: string | null;
    title: string;
    subtitle: string | null;
    chime: boolean;
    /** Empty: every screen that matches the room */
    screenIds: string[];
    /** Null: until cleared */
    showUntil: string | null;
    createdAt: string;
}

export type Announcement = GroupAnnouncement | ManualAnnouncement;

export interface AnnouncementSettings {
    announcementSeconds: number;
    announceNextGroup: boolean;
    waitingAreaText: string | null;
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
    const duration = announcement.durationMs ?? ANNOUNCEMENT_MS;
    return [...queue, { announcement, showAt, hideAt: showAt + duration }];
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

/**
 * Whether a screen shows a message: the screens it names, or else every
 * screen of its room, and the screens for all rooms
 */
export const isMessageForScreen = (
    message: Pick<ManualAnnouncement, "roomId" | "screenIds">,
    screen: { id: string | null; roomId: string | null }
) =>
    message.screenIds.length > 0
        ? screen.id !== null && message.screenIds.includes(screen.id)
        : message.roomId === null ||
          screen.roomId === null ||
          message.roomId === screen.roomId;

export const isMessageUp = (
    message: Pick<ManualAnnouncement, "showUntil">,
    now: number
) => message.showUntil === null || new Date(message.showUntil).getTime() > now;

/** The newest message still up; a newer one covers an older one */
export const currentMessage = <
    T extends Pick<ManualAnnouncement, "showUntil" | "createdAt">,
>(
    messages: T[],
    now: number
) =>
    messages
        .filter((message) => isMessageUp(message, now))
        .reduce<T | null>(
            (newest, message) =>
                !newest || message.createdAt >= newest.createdAt
                    ? message
                    : newest,
            null
        );

/** The messages up now, for screens that start or reconnect; public */
export const announcementsQuery = backendQuery<ManualAnnouncement[]>(
    "announcements",
    { useAuth: false }
);

export const announcementSettingsQuery = backendQuery<AnnouncementSettings>(
    "announcements/settings"
);

export interface NewAnnouncement {
    title: string;
    subtitle: string | null;
    roomId: string | null;
    screenIds: string[];
    chime: boolean;
    /** Null: until cleared */
    seconds: number | null;
}

export const createAnnouncement = (announcement: NewAnnouncement) =>
    send(
        "announcements",
        "POST",
        announcement,
        "Couldn't put the announcement up"
    );

/** A message saved to put up on every screen in one click */
export interface AnnouncementPreset {
    id: string;
    title: string;
    subtitle: string | null;
}

export const announcementPresetsQuery = backendQuery<AnnouncementPreset[]>(
    "announcements/presets"
);

export const addAnnouncementPreset = (
    preset: Pick<AnnouncementPreset, "title" | "subtitle">
) => send("announcements/presets", "POST", preset, "Couldn't save the message");

export const removeAnnouncementPreset = (id: string) =>
    send(
        `announcements/presets/${id}`,
        "DELETE",
        undefined,
        "Couldn't remove the message"
    );

/** A saved message on every screen, with the chime, until someone clears it */
export const announcePreset = (preset: AnnouncementPreset) =>
    createAnnouncement({
        title: preset.title,
        subtitle: preset.subtitle,
        roomId: null,
        screenIds: [],
        chime: true,
        seconds: null,
    });

export const clearAnnouncement = (id: string) =>
    send(
        `announcements/${id}/clear`,
        "POST",
        undefined,
        "Couldn't clear the announcement"
    );

export const callNextGroup = (roomId: string) =>
    send(
        "announcements/next-group",
        "POST",
        { roomId },
        "Couldn't call the next group"
    );

export const updateAnnouncementSettings = (settings: AnnouncementSettings) =>
    send(
        "announcements/settings",
        "PUT",
        settings,
        "Couldn't save the announcement settings"
    );

/** "Every screen", "Screens in Main hall", or the screens by name */
export const describeTarget = (
    announcement: Pick<ManualAnnouncement, "roomId" | "screenIds">,
    rooms: { id: string; name: string }[],
    screens: { id: string; name: string }[]
) => {
    if (announcement.screenIds.length > 0) {
        const names = announcement.screenIds
            .map((id) => screens.find((screen) => screen.id === id)?.name)
            .filter((name): name is string => !!name);
        return names.length > 0 ? names.join(", ") : "Removed screens";
    }
    if (announcement.roomId === null) return "Every screen";
    const room = rooms.find((r) => r.id === announcement.roomId);
    return room ? `Screens in ${room.name}` : "A removed room";
};
