import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import { StoredWcifService } from 'src/db/storedWcif.service';
import { Competition as Wcif, getRoundInfoFromWcif } from 'wcif-helpers';

import { getResultState, roundRulesFor } from '../competition/groupChange';
import { loadRoundStates, roundIdOf } from '../competition/roundState';
import { DELEGATE_ROLES } from '../delegate-grant/delegateCoverage';
import { StaffRole } from '../generated/prisma/client';
import { isH2hRound } from '../h2h/h2hRound';
import {
  getCountingAttempts,
  getSingleAndAverage,
  toAttemptResult,
} from '../result/helpers';
import { personalBestBefore, WcifPersonalBest } from '../result/personalBest';
import { getNextGroupInRoom, localDate } from '../wcif-helpers';
import { groupSlots } from './attendanceStatistics';
import {
  dayOfGroup,
  findReplacements,
  groupsClash,
  GroupTimes,
  ReplacementPersonalBest,
  ReplacementRole,
  Replacements,
  startsSoonAfter,
} from './replacements';

/** Longer than any day, so a window this wide around a group covers its day */
const DAY_WINDOW_MS = 26 * 60 * 60 * 1000;

interface RoomGroups {
  name: string;
  currentGroupIds: string[];
  startedGroupIds: string[];
}

/** What the round ranks by, so what a scrambler's level is read from */
const personalBestType = (roundId: string, wcif: Wcif) => {
  const format = getRoundInfoFromWcif(roundId, wcif)?.format;
  if (format === 'a' || format === 'm') return 'average';
  // Head to head has no ranking of its own; blindfolded is about singles
  if (format === 'h')
    return roundId.startsWith('333bf-') ? 'single' : 'average';
  return 'single';
};

/**
 * People free to judge or scramble in a group (SPEC-024). Loads what the
 * rules in replacements.ts read.
 */
@Injectable()
export class ReplacementsService {
  constructor(
    private readonly prisma: DbService,
    private readonly storedWcif: StoredWcifService,
  ) {}

  async forGroup(
    groupId: string,
    role: ReplacementRole,
    now = Date.now(),
  ): Promise<Replacements> {
    const wcif = await this.storedWcif.get();
    if (!wcif) throw new NotFoundException('Competition not found');
    const [rooms, rows, persons] = await Promise.all([
      this.prisma.room.findMany({
        select: { name: true, currentGroupIds: true, startedGroupIds: true },
      }),
      this.prisma.staffActivity.findMany({
        select: {
          personId: true,
          groupId: true,
          role: true,
          status: true,
          isAssigned: true,
          noShow: true,
          replacedById: true,
        },
      }),
      this.prisma.person.findMany({
        select: {
          id: true,
          name: true,
          avatarUrl: true,
          registrantId: true,
          wcaId: true,
          checkedInAt: true,
          fkmTimeHistory: { select: { judged: true, scrambled: true } },
        },
      }),
    ]);
    const times: GroupTimes = {
      slots: groupSlots(wcif),
      running: new Set(rooms.flatMap((room) => room.currentGroupIds)),
      started: new Set(rooms.flatMap((room) => room.startedGroupIds)),
      now,
    };
    if (!times.slots.has(groupId) && !times.running.has(groupId)) {
      throw new NotFoundException('This group is not in the schedule');
    }

    // Whether someone is done matters only where it decides if they are free
    const competingGroupIds = [
      ...new Set(
        rows
          .filter((row) => row.role === StaffRole.COMPETITOR)
          .map((row) => row.groupId),
      ),
    ].filter(
      (id) =>
        id === groupId ||
        groupsClash(groupId, id, times) ||
        startsSoonAfter(groupId, id, times) !== null,
    );
    const timeZone = wcif.schedule.venues[0]?.timezone ?? 'UTC';
    const [isDone, workers, seen, personalBests] = await Promise.all([
      this.doneIn(competingGroupIds, rooms, wcif),
      this.workersHere(role),
      this.seenAround(groupId, times, timeZone),
      role === StaffRole.SCRAMBLER
        ? this.personalBests(roundIdOf(groupId), wcif, persons)
        : new Map<string, ReplacementPersonalBest>(),
    ]);
    const { day, zone } = this.dayAndZone(groupId, times, timeZone);
    for (const person of persons) {
      const { checkedInAt } = person;
      if (checkedInAt && localDate(checkedInAt.getTime(), zone) === day) {
        seen.add(person.id);
      }
    }
    const officials = new Set(
      wcif.persons
        .filter((person) =>
          person.roles?.some((r) =>
            [...DELEGATE_ROLES, 'organizer'].includes(r),
          ),
        )
        .map((person) => person.registrantId),
    );
    const idsWhere = (matches: (person: (typeof persons)[number]) => boolean) =>
      persons.filter(matches).map((person) => person.id);
    return findReplacements({
      groupId,
      role,
      times,
      timeZone,
      persons,
      rows,
      isDone,
      didTheJob: new Set([
        ...workers,
        ...idsWhere(({ fkmTimeHistory }) => {
          const earlier =
            role === StaffRole.SCRAMBLER
              ? fkmTimeHistory?.scrambled
              : fkmTimeHistory?.judged;
          return (earlier ?? 0) > 0;
        }),
      ]),
      seen,
      neededElsewhere: new Set(
        idsWhere(
          ({ registrantId }) =>
            registrantId !== null && officials.has(registrantId),
        ),
      ),
      personalBests,
    });
  }

  private dayAndZone(groupId: string, times: GroupTimes, timeZone: string) {
    const zone = times.slots.get(groupId)?.timeZone ?? timeZone;
    return { zone, day: dayOfGroup(groupId, times, zone) };
  }

  /** Who has no attempts left in each of the groups */
  private async doneIn(groupIds: string[], rooms: RoomGroups[], wcif: Wcif) {
    const roundIds = [...new Set(groupIds.map(roundIdOf))];
    const h2hRoundIds = roundIds.filter((id) => isH2hRound(id, wcif));
    const [stateOf, finishedBrackets] = await Promise.all([
      loadRoundStates(this.prisma, roundIds),
      h2hRoundIds.length === 0
        ? []
        : this.prisma.h2hBracket.findMany({
            where: { roundId: { in: h2hRoundIds }, status: 'FINISHED' },
            select: { roundId: true },
          }),
    ]);
    const finishedRoundIds = new Set(finishedBrackets.map((b) => b.roundId));
    const done = new Map<string, Set<string>>();
    for (const groupId of groupIds) {
      const roundId = roundIdOf(groupId);
      const state = stateOf(roundId);
      const rules = roundRulesFor(roundId, wcif, {
        freshSetGrantIds: state.freshSetGrantIds,
        hasNextGroup: this.hasNextGroup(groupId, rooms, wcif),
      });
      done.set(
        groupId,
        new Set([
          // A removed result (Regulation 9t) has no attempts left to do
          ...state.removed.map((removed) => removed.personId),
          ...state.results
            .filter(
              (result) => getResultState(result.attempts, rules) === 'done',
            )
            .map((result) => result.personId),
        ]),
      );
    }
    return (personId: string, groupId: string) =>
      finishedRoundIds.has(roundIdOf(groupId)) ||
      (done.get(groupId)?.has(personId) ?? false);
  }

  /** Whether another group of the round follows in the room it is run in */
  private hasNextGroup(groupId: string, rooms: RoomGroups[], wcif: Wcif) {
    const running = rooms.filter((r) => r.currentGroupIds.includes(groupId));
    return (running.length > 0 ? running : rooms).some(
      (room) => getNextGroupInRoom(groupId, room.name, wcif) !== null,
    );
  }

  /** Everyone who did the job in an attempt at this competition */
  private async workersHere(role: ReplacementRole) {
    if (role === StaffRole.SCRAMBLER) {
      const attempts = await this.prisma.attempt.groupBy({
        by: ['scramblerId'],
        where: { scramblerId: { not: null } },
      });
      return attempts.flatMap((a) => a.scramblerId ?? []);
    }
    const attempts = await this.prisma.attempt.groupBy({
      by: ['judgeId'],
      where: { judgeId: { not: null } },
    });
    return attempts.flatMap((a) => a.judgeId ?? []);
  }

  /** Everyone who solved, judged or scrambled on the group's day */
  private async seenAround(
    groupId: string,
    times: GroupTimes,
    timeZone: string,
  ) {
    const { day, zone } = this.dayAndZone(groupId, times, timeZone);
    const around = times.slots.get(groupId)?.start ?? times.now;
    const window = {
      gte: new Date(around - DAY_WINDOW_MS),
      lte: new Date(around + DAY_WINDOW_MS),
    };
    const attempts = await this.prisma.attempt.findMany({
      where: {
        OR: [
          { solvedAt: window },
          { scrambledAt: window },
          { solvedAt: null, scrambledAt: null, createdAt: window },
        ],
      },
      select: {
        judgeId: true,
        scramblerId: true,
        solvedAt: true,
        scrambledAt: true,
        createdAt: true,
        result: { select: { personId: true } },
      },
    });
    const seen = new Set<string>();
    for (const attempt of attempts) {
      const at = attempt.solvedAt ?? attempt.scrambledAt ?? attempt.createdAt;
      if (localDate(at.getTime(), zone) !== day) continue;
      seen.add(attempt.result.personId);
      if (attempt.judgeId) seen.add(attempt.judgeId);
      if (attempt.scramblerId) seen.add(attempt.scramblerId);
    }
    return seen;
  }

  /** From the WCA, lowered by results here (SPEC-017) */
  private async personalBests(
    roundId: string,
    wcif: Wcif,
    persons: { id: string; registrantId: number | null }[],
  ) {
    const eventId = roundId.split('-r')[0];
    const type = personalBestType(roundId, wcif);
    const results = await this.prisma.result.findMany({
      where: { eventId },
      select: { personId: true, roundId: true, attempts: true },
    });
    const here = new Map<
      string,
      { single: number; average: number | null }[]
    >();
    for (const result of results) {
      const format = getRoundInfoFromWcif(result.roundId, wcif)?.format ?? '';
      const best = getSingleAndAverage(
        getCountingAttempts(result.attempts).map(toAttemptResult),
        format,
      );
      here.set(result.personId, [...(here.get(result.personId) ?? []), best]);
    }
    const wcaBests = new Map(
      wcif.persons.map((person) => [
        person.registrantId,
        person.personalBests as WcifPersonalBest[] | undefined,
      ]),
    );
    const bests = new Map<string, ReplacementPersonalBest>();
    for (const { id, registrantId } of persons) {
      const value = personalBestBefore(
        registrantId === null ? undefined : wcaBests.get(registrantId),
        eventId,
        here.get(id) ?? [],
      )[type];
      if (value !== null) bests.set(id, { type, value });
    }
    return bests;
  }
}
