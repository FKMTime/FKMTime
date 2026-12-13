import { Competition as Wcif } from 'wcif-helpers';

import {
  buildGroupAnnouncements,
  byLastName,
  competitorsInGroup,
  settingsOf,
  WAITING_AREA_INSTRUCTION,
} from './groupAnnouncement';

const group = (id: number, activityCode: string, startTime: string) => ({
  id,
  activityCode,
  startTime,
  childActivities: [],
});

const competitor = (name: string, activityId: number) => ({
  name,
  assignments: [{ activityId, assignmentCode: 'competitor' }],
});

// Two rooms run the same round, so a group's code is in both
const wcif = {
  persons: [
    competitor('Oskar Pelletin', 21),
    competitor('Mira Quellbrook', 11),
    competitor('Hugo Varenne (Гуго Варенн)', 11),
    competitor('Nadia Holmquist', 11),
  ],
  schedule: {
    venues: [
      {
        rooms: [
          {
            name: 'Main hall',
            activities: [
              {
                activityCode: '333-r1',
                childActivities: [
                  group(12, '333-r1-g2', '2026-12-13T10:20:00Z'),
                  group(11, '333-r1-g1', '2026-12-13T10:00:00Z'),
                ],
              },
            ],
          },
          {
            name: 'Side room',
            activities: [
              {
                activityCode: '333-r1',
                childActivities: [
                  group(21, '333-r1-g1', '2026-12-13T10:00:00Z'),
                ],
              },
            ],
          },
        ],
      },
    ],
  },
} as unknown as Wcif;

const room = { id: 'room1', name: 'Main hall', color: '#16a34a' };

describe('group announcements (SPEC-022)', () => {
  it("lists the competitors in the room's group, by last name", () => {
    expect(competitorsInGroup('333-r1-g1', 'Main hall', wcif)).toEqual([
      'Nadia Holmquist',
      'Mira Quellbrook',
      'Hugo Varenne (Гуго Варенн)',
    ]);
  });

  it('falls back to any room when the room is not in the schedule', () => {
    expect(competitorsInGroup('333-r1-g1', 'Renamed room', wcif)).toHaveLength(
      4,
    );
  });

  it('sorts by the last name before the local name in brackets', () => {
    expect(['Ida Zeller (Ида)', 'Ana Brook'].sort(byLastName)).toEqual([
      'Ana Brook',
      'Ida Zeller (Ида)',
    ]);
  });

  it('announces the next group in the room as starting soon', () => {
    const now = new Date('2026-12-13T10:05:00Z');
    const [started, next] = buildGroupAnnouncements(
      room,
      '333-r1-g1',
      wcif,
      now,
    );

    expect(started).toMatchObject({
      kind: 'groupStarted',
      roomName: 'Main hall',
      roomColor: '#16a34a',
      groupId: '333-r1-g1',
      // Started 5 minutes late, so the next group is expected 5 minutes late
      next: {
        groupId: '333-r1-g2',
        startTime: '2026-12-13T10:20:00Z',
        estimatedStart: '2026-12-13T10:25:00.000Z',
      },
      createdAt: now.toISOString(),
    });
    expect(next).toMatchObject({
      kind: 'groupNext',
      groupId: '333-r1-g2',
      competitors: [],
      next: null,
    });
    expect(started.id).not.toEqual(next.id);
  });

  it("has no starting soon card after the round's last group", () => {
    const announcements = buildGroupAnnouncements(room, '333-r1-g2', wcif);

    expect(announcements).toHaveLength(1);
    expect(announcements[0]).toMatchObject({
      kind: 'groupStarted',
      next: null,
    });
  });
});

describe('group announcement settings (SPEC-022)', () => {
  const now = new Date('2026-12-13T10:05:00Z');

  it('keeps each card up for the competition card length', () => {
    const cards = buildGroupAnnouncements(room, '333-r1-g1', wcif, now, {
      announcementSeconds: 45,
      announceNextGroup: true,
      waitingAreaText: null,
    });

    expect(cards.map((card) => card.durationMs)).toEqual([45_000, 45_000]);
  });

  it('sends the next group to the waiting area in the default words', () => {
    const [started, next] = buildGroupAnnouncements(
      room,
      '333-r1-g1',
      wcif,
      now,
    );

    expect(started.instruction).toBeNull();
    expect(next.instruction).toBe(WAITING_AREA_INSTRUCTION);
  });

  it("uses the organisers' own words for the waiting area", () => {
    const [, next] = buildGroupAnnouncements(room, '333-r1-g1', wcif, now, {
      announcementSeconds: 20,
      announceNextGroup: true,
      waitingAreaText: 'Wait by the blue door, please.',
    });

    expect(next.instruction).toBe('Wait by the blue door, please.');
  });

  it('has no starting soon card when the competition switched it off', () => {
    const cards = buildGroupAnnouncements(room, '333-r1-g1', wcif, now, {
      announcementSeconds: 20,
      announceNextGroup: false,
      waitingAreaText: null,
    });

    expect(cards.map((card) => card.kind)).toEqual(['groupStarted']);
  });

  it('falls back to the defaults for a competition row without settings', () => {
    expect(settingsOf(null)).toEqual({
      announcementSeconds: 20,
      announceNextGroup: true,
      waitingAreaText: null,
    });
  });
});
