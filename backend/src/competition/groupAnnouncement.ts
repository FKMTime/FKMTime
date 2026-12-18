import { randomUUID } from 'crypto';
import { Activity, Competition as Wcif } from 'wcif-helpers';

import { getNextGroupInRoom } from '../wcif-helpers';

/**
 * What the venue screens show when a room starts a group (SPEC-022): a
 * "Now" card with the group's competitors, then a "starting soon" card for
 * the group after it in the same room
 */
export interface GroupAnnouncement {
  id: string;
  kind: 'groupStarted' | 'groupNext';
  roomId: string;
  roomName: string;
  roomColor: string;
  groupId: string;
  /** Competitors in the group, by last name; empty for "starting soon" */
  competitors: string[];
  /**
   * The group after this one in the room: when the schedule has it, and when
   * it should start given how late or early this group started
   */
  next: { groupId: string; startTime: string; estimatedStart: string } | null;
  /** How long the card stays up */
  durationMs: number;
  /** Where "starting soon" sends people; null on the "Now" card */
  instruction: string | null;
  createdAt: string;
}

/** The competition's settings for the group cards */
export interface GroupAnnouncementSettings {
  announcementSeconds: number;
  announceNextGroup: boolean;
  waitingAreaText: string | null;
}

export const WAITING_AREA_INSTRUCTION =
  'Please come to the waiting area by the stage.';

export const DEFAULT_ANNOUNCEMENT_SETTINGS: GroupAnnouncementSettings = {
  announcementSeconds: 20,
  announceNextGroup: true,
  waitingAreaText: null,
};

/** The settings from a competition row, the defaults for what it lacks */
export const settingsOf = (
  competition: Partial<GroupAnnouncementSettings> | null | undefined,
): GroupAnnouncementSettings => ({
  announcementSeconds:
    competition?.announcementSeconds ??
    DEFAULT_ANNOUNCEMENT_SETTINGS.announcementSeconds,
  announceNextGroup:
    competition?.announceNextGroup ??
    DEFAULT_ANNOUNCEMENT_SETTINGS.announceNextGroup,
  waitingAreaText: competition?.waitingAreaText ?? null,
});

interface AnnouncedRoom {
  id: string;
  name: string;
  color: string;
}

/** "Ida Ferncastle (Ида Ферн)" → "Ferncastle": the WCA puts a local name in brackets */
const lastName = (name: string) =>
  name
    .replace(/\s*\(.*\)\s*$/, '')
    .trim()
    .split(/\s+/)
    .pop() ?? name;

export const byLastName = (a: string, b: string) =>
  lastName(a).localeCompare(lastName(b)) || a.localeCompare(b);

/**
 * The group's activities in the WCIF room of the same name, or in any room
 * if the room isn't in the schedule under that name
 */
const groupActivities = (groupId: string, roomName: string, wcif: Wcif) => {
  const rooms = (wcif.schedule?.venues ?? []).flatMap((venue) => venue.rooms);
  const inRooms = (candidates: typeof rooms) =>
    candidates
      .flatMap((room) => room.activities)
      .flatMap((activity) => activity.childActivities ?? [])
      .filter((activity: Activity) => activity.activityCode === groupId);
  const named = inRooms(rooms.filter((room) => room.name === roomName));
  return named.length > 0 ? named : inRooms(rooms);
};

export const competitorsInGroup = (
  groupId: string,
  roomName: string,
  wcif: Wcif,
) => {
  const activityIds = new Set(
    groupActivities(groupId, roomName, wcif).map((activity) => activity.id),
  );
  return wcif.persons
    .filter((person) =>
      (person.assignments ?? []).some(
        (assignment) =>
          assignment.assignmentCode === 'competitor' &&
          activityIds.has(assignment.activityId),
      ),
    )
    .map((person) => person.name)
    .sort(byLastName);
};

/**
 * The announcements for a room starting a group: the "Now" card, and a
 * "starting soon" card for the next group when the room has one and the
 * competition wants it
 */
export const buildGroupAnnouncements = (
  room: AnnouncedRoom,
  groupId: string,
  wcif: Wcif,
  now = new Date(),
  settings: GroupAnnouncementSettings = DEFAULT_ANNOUNCEMENT_SETTINGS,
): GroupAnnouncement[] => {
  const nextGroup = getNextGroupInRoom(groupId, room.name, wcif);
  const [current] = groupActivities(groupId, room.name, wcif);
  // The room runs as late as this group started
  const delayMs = current
    ? now.getTime() - new Date(current.startTime).getTime()
    : 0;
  const next = nextGroup
    ? {
        groupId: nextGroup.activityCode,
        startTime: nextGroup.startTime,
        estimatedStart: new Date(
          new Date(nextGroup.startTime).getTime() + delayMs,
        ).toISOString(),
      }
    : null;
  const base = {
    roomId: room.id,
    roomName: room.name,
    roomColor: room.color,
    durationMs: settings.announcementSeconds * 1000,
    createdAt: now.toISOString(),
  };
  const started: GroupAnnouncement = {
    ...base,
    id: randomUUID(),
    kind: 'groupStarted',
    groupId,
    competitors: competitorsInGroup(groupId, room.name, wcif),
    next,
    instruction: null,
  };
  if (!next || !settings.announceNextGroup) return [started];
  return [
    started,
    {
      ...base,
      id: randomUUID(),
      kind: 'groupNext',
      groupId: next.groupId,
      competitors: [],
      next: null,
      instruction: settings.waitingAreaText ?? WAITING_AREA_INSTRUCTION,
    },
  ];
};
