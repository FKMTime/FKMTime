import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { AppGateway } from 'src/app.gateway';
import { personWhereCardId } from 'src/phone-key/phoneKey';

import { logChanges } from '../change-log/changeLog';
import { DbService, runInTransaction, Tx } from '../db/db.service';
import {
  Prisma,
  StaffActivityStatus,
  StaffRole,
} from '../generated/prisma/client';
import { attemptGroupResolver } from '../result/staffingWarnings';
import { getTranslation } from '../translations/translations';
import {
  AttendanceStatistics,
  computeAttendanceStatistics,
  happenedGroups,
  ScheduleWcif,
} from './attendanceStatistics';
import { groupWork, workMismatches } from './attendanceWork';
import { AddNotAssignedPersonDto } from './dto/addNotAssignedPerson.dto';
import { CreateAttendaceDto } from './dto/createAttendance.dto';
import { MarkReplacedDto } from './dto/markReplaced.dto';
import { RestoreAttendanceDto } from './dto/restoreAttendance.dto';
import { SetNoShowDto } from './dto/setNoShow.dto';
import { UpdateCommentDto } from './dto/updateComment.dto';

/**
 * Tags that can't go with a status, cleared whenever a row moves to it:
 * left early needs them to have done the job, a no-show needs them absent,
 * and nobody replaced someone who did the job themselves.
 */
export const tagsClearedBy = (
  status: StaffActivityStatus,
): Prisma.StaffActivityUncheckedUpdateInput => {
  switch (status) {
    case StaffActivityStatus.PRESENT:
    case StaffActivityStatus.LATE:
      return { noShow: false, replacedById: null };
    case StaffActivityStatus.REPLACED:
      return { leftEarly: false, noShow: false };
    case StaffActivityStatus.ABSENT:
      return { leftEarly: false };
  }
};

const replacedByInclude = { replacedBy: { select: { id: true, name: true } } };

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: DbService,
    private readonly appGateway: AppGateway,
  ) {}

  async getAttendanceByGroupId(groupId: string) {
    return this.prisma.staffActivity.findMany({
      where: {
        groupId,
      },
      include: {
        person: true,
        device: true,
        ...replacedByInclude,
      },
    });
  }

  async getRoundStaffing(roundId: string) {
    const runner = await this.prisma.staffActivity.findFirst({
      where: {
        groupId: { startsWith: `${roundId}-g` },
        role: StaffRole.RUNNER,
        isAssigned: true,
      },
      select: { id: true },
    });
    return { hasAssignedRunners: runner !== null };
  }

  /**
   * Missed counts only groups that happened: everyone is absent until they
   * scan in, so a group still ahead would count as missed. A no-show is
   * known in advance, so it shows for groups still ahead too.
   */
  async getMostMissedAssignments() {
    const [persons, activities, happened] = await Promise.all([
      this.prisma.person.findMany(),
      this.prisma.staffActivity.findMany(),
      this.happenedGroupIds(),
    ]);
    const data = persons.map((person) => {
      const own = activities.filter(
        (activity) => activity.personId === person.id,
      );
      const staffing = own.filter(
        (activity) => activity.role !== StaffRole.COMPETITOR,
      );
      const withStatus = (status: StaffActivityStatus) =>
        staffing.filter((activity) => activity.status === status);
      const missedAssignments = withStatus(StaffActivityStatus.ABSENT).filter(
        (activity) => happened.has(activity.groupId),
      );
      const lateAssignments = withStatus(StaffActivityStatus.LATE);
      const presentButReplacedAssignments = withStatus(
        StaffActivityStatus.REPLACED,
      );
      const leftEarlyAssignments = staffing.filter(
        (activity) => activity.leftEarly,
      );
      const noShowAssignments = staffing.filter((activity) => activity.noShow);
      const comments = own.filter((activity) => activity.comment !== null);
      return {
        person,
        missedAssignments,
        missedAssignmentsCount: missedAssignments.length,
        lateAssignments,
        lateAssignmentsCount: lateAssignments.length,
        presentButReplacedAssignments,
        presentButReplacedAssignmentsCount:
          presentButReplacedAssignments.length,
        leftEarlyAssignments,
        leftEarlyAssignmentsCount: leftEarlyAssignments.length,
        noShowAssignments,
        noShowAssignmentsCount: noShowAssignments.length,
        comments,
        commentsCount: comments.length,
      };
    });

    return data.sort(
      (a, b) => b.missedAssignmentsCount - a.missedAssignmentsCount,
    );
  }

  /**
   * Adds someone as present, or as expected in a group still ahead: absent
   * until they scan in, like assigned staff (SPEC-024).
   */
  async addNotAssignedPerson(groupId: string, data: AddNotAssignedPersonDto) {
    const person = await this.prisma.person.findUnique({
      where: {
        id: data.personId,
      },
    });

    if (!person) {
      throw new HttpException('Person not found', HttpStatus.NOT_FOUND);
    }

    const activityForGroup = await this.prisma.staffActivity.findFirst({
      where: {
        groupId: groupId,
        personId: person.id,
        role: data.role,
        status: { not: StaffActivityStatus.ABSENT },
      },
    });

    // Adding them again would overwrite being late or replaced
    if (activityForGroup) {
      throw new HttpException(
        `This person is already marked as ${activityForGroup.status.toLowerCase()} in this role in this group.`,
        HttpStatus.CONFLICT,
      );
    }

    const attendance = await this.updateLogged((db) =>
      db.staffActivity.upsert({
        where: {
          personId_groupId_role: {
            groupId: groupId,
            personId: person.id,
            role: data.role,
          },
        },
        update: data.expected
          ? {}
          : {
              status: StaffActivityStatus.PRESENT,
              ...tagsClearedBy(StaffActivityStatus.PRESENT),
            },
        create: {
          groupId: groupId,
          person: {
            connect: {
              id: person.id,
            },
          },
          role: data.role,
          status: data.expected
            ? StaffActivityStatus.ABSENT
            : StaffActivityStatus.PRESENT,
          isAssigned: false,
        },
      }),
    );

    this.appGateway.handleNewAttendance(groupId, person.id);
    return attendance;
  }

  async getStaffActivitiesByPersonId(id: string) {
    return this.prisma.staffActivity.findMany({
      where: {
        person: {
          id: id,
        },
      },
      include: {
        device: true,
        ...replacedByInclude,
      },
    });
  }

  async markAsPresent(id: string) {
    const attendance = await this.updateLogged((db) =>
      db.staffActivity.update({
        where: {
          id,
        },
        data: {
          status: StaffActivityStatus.PRESENT,
          ...tagsClearedBy(StaffActivityStatus.PRESENT),
        },
      }),
    );
    this.appGateway.handleNewAttendance(
      attendance.groupId,
      attendance.personId,
    );
    return attendance;
  }

  /**
   * Returns the staff activity written. Inside a caller's transaction, the
   * caller logs it with its other changes.
   */
  async markCompetitorAsPresent(
    competitorId: string,
    groupId: string,
    deviceId?: string,
    tx?: Tx,
  ): Promise<string> {
    if (!tx) {
      return this.inLoggedTransaction((own) =>
        this.markCompetitorAsPresent(competitorId, groupId, deviceId, own),
      );
    }
    const activity = await tx.db.staffActivity.upsert({
      where: {
        personId_groupId_role: {
          groupId: groupId,
          personId: competitorId,
          role: StaffRole.COMPETITOR,
        },
      },
      update: {
        device: deviceId
          ? {
              connect: {
                id: deviceId,
              },
            }
          : undefined,
        status: StaffActivityStatus.PRESENT,
        // They came after all
        noShow: false,
      },
      create: {
        groupId: groupId,
        person: {
          connect: {
            id: competitorId,
          },
        },
        device: deviceId
          ? {
              connect: {
                id: deviceId,
              },
            }
          : undefined,
        role: StaffRole.COMPETITOR,
        status: StaffActivityStatus.PRESENT,
        isAssigned: false,
      },
    });
    this.notifyAttendance(groupId, competitorId, tx);
    return activity.id;
  }

  /** Returns the staff activity written, as markCompetitorAsPresent does */
  async markJudgeAsPresent(
    judgeId: string,
    groupId: string,
    deviceId: string,
    tx?: Tx,
  ): Promise<string> {
    if (!tx) {
      return this.inLoggedTransaction((own) =>
        this.markJudgeAsPresent(judgeId, groupId, deviceId, own),
      );
    }
    const activity = await tx.db.staffActivity.upsert({
      where: {
        personId_groupId_role: {
          groupId: groupId,
          personId: judgeId,
          role: 'JUDGE',
        },
      },
      update: {
        device: {
          connect: {
            id: deviceId,
          },
        },
        status: StaffActivityStatus.PRESENT,
        noShow: false,
        replacedBy: { disconnect: true },
      },
      create: {
        groupId: groupId,
        person: {
          connect: {
            id: judgeId,
          },
        },
        device: {
          connect: {
            id: deviceId,
          },
        },
        role: 'JUDGE',
        status: StaffActivityStatus.PRESENT,
        isAssigned: false,
      },
    });
    this.notifyAttendance(groupId, judgeId, tx);
    return activity.id;
  }

  /** Inside a transaction, the panel hears of it once it commits */
  private notifyAttendance(groupId: string, personId: string, tx?: Tx) {
    const notify = () => this.appGateway.handleNewAttendance(groupId, personId);
    if (tx) tx.afterCommit(notify);
    else notify();
  }

  /** Runs a write of one staff activity in a transaction that logs it */
  private inLoggedTransaction(work: (tx: Tx) => Promise<string>) {
    return runInTransaction(this.prisma, async (tx) => {
      const id = await work(tx);
      await logChanges(tx.db, { staffActivity: [id] });
      return id;
    });
  }

  /** Writes one staff activity and logs it */
  private updateLogged<T extends { id: string }>(
    write: (db: Tx['db']) => Promise<T>,
  ) {
    return runInTransaction(this.prisma, async ({ db }) => {
      const activity = await write(db);
      await logChanges(db, { staffActivity: [activity.id] });
      return activity;
    });
  }

  /** Rules and the "group happened" signal: see attendanceStatistics.ts */
  async getAttendanceStatistics(): Promise<AttendanceStatistics> {
    const [activities, happened, competition, attempts, competing] =
      await Promise.all([
        this.prisma.staffActivity.findMany({
          where: { role: { not: StaffRole.COMPETITOR } },
          include: {
            person: { select: { name: true } },
            replacedBy: { select: { name: true } },
          },
        }),
        this.happenedGroupIds(),
        this.prisma.competition.findFirst({ select: { wcif: true } }),
        this.prisma.attempt.findMany({
          where: {
            OR: [{ judgeId: { not: null } }, { scramblerId: { not: null } }],
          },
          select: {
            judgeId: true,
            scramblerId: true,
            status: true,
            value: true,
            originalTime: true,
            solvedAt: true,
            scrambledAt: true,
            result: { select: { personId: true, roundId: true } },
          },
        }),
        this.prisma.staffActivity.findMany({
          where: {
            role: StaffRole.COMPETITOR,
            status: StaffActivityStatus.PRESENT,
          },
          select: { personId: true, groupId: true, role: true, status: true },
        }),
      ]);
    const work = groupWork(attempts, attemptGroupResolver(competing));
    const names = await this.workerNames(activities, work);
    return computeAttendanceStatistics(
      activities,
      happened,
      competition?.wcif as ScheduleWcif | undefined,
      { items: work, mismatches: workMismatches(activities, work, names) },
    );
  }

  /** Names for people with entries, including ones not on any list */
  private async workerNames(
    activities: { personId: string; person: { name: string } }[],
    work: { personId: string }[],
  ) {
    const names = new Map(
      activities.map((activity) => [activity.personId, activity.person.name]),
    );
    const missing = [
      ...new Set(
        work.map((item) => item.personId).filter((id) => !names.has(id)),
      ),
    ];
    if (missing.length > 0) {
      const persons = await this.prisma.person.findMany({
        where: { id: { in: missing } },
        select: { id: true, name: true },
      });
      for (const person of persons) names.set(person.id, person.name);
    }
    return names;
  }

  /** Groups whose assignments count, see happenedGroups */
  private async happenedGroupIds() {
    const [rooms, attended] = await Promise.all([
      this.prisma.room.findMany({
        select: { startedGroupIds: true, currentGroupIds: true },
      }),
      this.prisma.staffActivity.findMany({
        where: {
          status: {
            in: [StaffActivityStatus.PRESENT, StaffActivityStatus.LATE],
          },
        },
        select: { groupId: true },
        distinct: ['groupId'],
      }),
    ]);
    return happenedGroups(
      rooms,
      attended.map((activity) => activity.groupId),
    );
  }

  /** For texts that no person's country decides */
  private async defaultLocale() {
    const competition = await this.prisma.competition.findFirst({
      select: { defaultLocale: true },
    });
    // Translations fall back to English for a missing locale, too
    return competition?.defaultLocale ?? 'en';
  }

  /**
   * A scan on an attendance device. The reply never reaches the device: the
   * connector ignores it and always tells the device the scan was marked.
   * Errors are still real errors, so they show up in the logs and as the
   * device's last error, instead of a "confirmed" that recorded nothing.
   */
  async createAttendance(data: CreateAttendaceDto) {
    const device = await this.prisma.device.findFirst({
      where: {
        espId: data.espId,
        retiredAt: null,
      },
      include: {
        room: true,
      },
    });

    if (!device) {
      return {
        message: getTranslation('stationNotFound', await this.defaultLocale()),
        shouldResetTime: false,
        status: 404,
        error: true,
        errorDetails: { key: 'stationNotFound' },
      };
    }

    const person = await this.prisma.person.findFirst({
      where: personWhereCardId(data.cardId.toString()),
    });

    if (!person) {
      return {
        message: getTranslation(
          'competitorNotFound',
          await this.defaultLocale(),
        ),
        shouldResetTime: false,
        status: 404,
        error: true,
        errorDetails: { key: 'competitorNotFound', cardId: data.cardId },
      };
    }

    if (device.room.currentGroupIds.length === 0) {
      return {
        message: getTranslation('noGroups', person.countryIso2 ?? 'en'),
        shouldResetTime: false,
        status: 400,
        error: true,
        errorDetails: { key: 'noGroups', cardId: data.cardId },
      };
    }

    const role =
      device.type === 'ATTENDANCE_SCRAMBLER'
        ? 'SCRAMBLER'
        : device.type === 'ATTENDANCE_RUNNER'
          ? 'RUNNER'
          : 'JUDGE';
    // A failed save throws: the socket server logs it, records an internal
    // error for the device and replies with an error
    await runInTransaction(this.prisma, async ({ db, afterCommit }) => {
      const changed: string[] = [];
      for (const groupId of device.room.currentGroupIds) {
        const activity = await db.staffActivity.upsert({
          where: {
            personId_groupId_role: {
              groupId: groupId,
              personId: person.id,
              role: role,
            },
          },
          create: {
            groupId: groupId,
            role: role,
            person: {
              connect: {
                id: person.id,
              },
            },
            device: {
              connect: {
                id: device.id,
              },
            },
            isAssigned: false,
            status: StaffActivityStatus.PRESENT,
          },
          update: {
            device: {
              connect: {
                id: device.id,
              },
            },
            status: StaffActivityStatus.PRESENT,
            noShow: false,
            replacedBy: { disconnect: true },
          },
        });
        changed.push(activity.id);
        // Only after the scan is saved: an open attendance page refetches
        // as soon as it hears this, and would otherwise miss the scan
        afterCommit(() =>
          this.appGateway.handleNewAttendance(groupId, person.id),
        );
      }
      await logChanges(db, { staffActivity: changed });
    });
    return {
      message: getTranslation(
        'attendanceConfirmed',
        person.countryIso2 ?? 'en',
      ),
    };
  }

  async updateComment(id: string, data: UpdateCommentDto) {
    const attendance = await this.updateLogged((db) =>
      db.staffActivity.update({
        where: {
          id: id,
        },
        data: {
          comment: data.comment,
        },
      }),
    );
    this.appGateway.handleNewAttendance(
      attendance.groupId,
      attendance.personId,
    );
    return attendance;
  }

  /**
   * Assigned staff become absent; anyone else is removed from the group, and
   * whoever they covered for needs cover again.
   */
  async markAsAbsent(id: string) {
    const attendance = await this.prisma.staffActivity.findUnique({
      where: {
        id: id,
      },
    });
    if (!attendance) {
      throw new HttpException('Attendance not found', HttpStatus.NOT_FOUND);
    }
    const uncovered = await runInTransaction(this.prisma, async ({ db }) => {
      if (attendance.isAssigned) {
        await db.staffActivity.update({
          where: { id },
          data: {
            status: StaffActivityStatus.ABSENT,
            ...tagsClearedBy(StaffActivityStatus.ABSENT),
          },
        });
        await logChanges(db, { staffActivity: [id] });
        return [];
      }
      await db.staffActivity.delete({ where: { id } });
      const covered = await db.staffActivity.updateManyAndReturn({
        where: {
          groupId: attendance.groupId,
          role: attendance.role,
          replacedById: attendance.personId,
        },
        data: { replacedById: null },
        select: { id: true, personId: true },
      });
      await logChanges(db, {
        staffActivity: [id, ...covered.map((activity) => activity.id)],
      });
      return covered.map((activity) => activity.personId);
    });
    [attendance.personId, ...uncovered].forEach((personId) =>
      this.appGateway.handleNewAttendance(attendance.groupId, personId),
    );
    return attendance;
  }

  async markAsLate(id: string) {
    const attendance = await this.updateLogged((db) =>
      db.staffActivity.update({
        where: {
          id: id,
        },
        data: {
          status: StaffActivityStatus.LATE,
          ...tagsClearedBy(StaffActivityStatus.LATE),
        },
      }),
    );
    this.appGateway.handleNewAttendance(
      attendance.groupId,
      attendance.personId,
    );
    return attendance;
  }

  async setLeftEarly(id: string, leftEarly: boolean) {
    const activity = await this.findActivity(id);
    const didTheJob: StaffActivityStatus[] = [
      StaffActivityStatus.PRESENT,
      StaffActivityStatus.LATE,
    ];
    if (leftEarly && !didTheJob.includes(activity.status)) {
      throw new HttpException(
        'Only someone who did the job can have left early',
        HttpStatus.CONFLICT,
      );
    }
    const attendance = await this.updateLogged((db) =>
      db.staffActivity.update({
        where: { id },
        data: { leftEarly },
      }),
    );
    this.appGateway.handleNewAttendance(
      attendance.groupId,
      attendance.personId,
    );
    return attendance;
  }

  /**
   * Someone else did the job. A replacement who isn't present in this group
   * and role yet is added as present, like a walk-in, or as expected when the
   * group is still ahead (SPEC-024).
   */
  async markAsReplaced(id: string, data: MarkReplacedDto) {
    const activity = await this.findActivity(id);
    if (data.replacedById === activity.personId) {
      throw new HttpException(
        'Nobody can replace themselves',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (data.replacedById) {
      const replacement = await this.prisma.person.findUnique({
        where: { id: data.replacedById },
      });
      if (!replacement) {
        throw new HttpException('Person not found', HttpStatus.NOT_FOUND);
      }
    }
    const status = data.wasPresent
      ? StaffActivityStatus.REPLACED
      : StaffActivityStatus.ABSENT;
    const replacementActivity = data.replacedById
      ? await this.prisma.staffActivity.findUnique({
          where: {
            personId_groupId_role: {
              personId: data.replacedById,
              groupId: activity.groupId,
              role: activity.role,
            },
          },
        })
      : null;
    const attendance = await runInTransaction(this.prisma, async ({ db }) => {
      const updated = await db.staffActivity.update({
        where: { id },
        data: {
          status,
          ...tagsClearedBy(status),
          replacedById: data.replacedById ?? null,
        },
      });
      const changed = [updated.id];
      // A replacement already marked present, or late, stays as recorded
      if (data.replacedById && !replacementActivity) {
        const created = await db.staffActivity.create({
          data: {
            personId: data.replacedById,
            groupId: activity.groupId,
            role: activity.role,
            status: data.expected
              ? StaffActivityStatus.ABSENT
              : StaffActivityStatus.PRESENT,
            isAssigned: false,
          },
        });
        changed.push(created.id);
      }
      if (
        !data.expected &&
        replacementActivity?.status === StaffActivityStatus.ABSENT
      ) {
        await db.staffActivity.update({
          where: { id: replacementActivity.id },
          data: {
            status: StaffActivityStatus.PRESENT,
            ...tagsClearedBy(StaffActivityStatus.PRESENT),
          },
        });
        changed.push(replacementActivity.id);
      }
      await logChanges(db, { staffActivity: changed });
      return updated;
    });
    if (data.replacedById) {
      this.appGateway.handleNewAttendance(activity.groupId, data.replacedById);
    }
    this.appGateway.handleNewAttendance(
      attendance.groupId,
      attendance.personId,
    );
    return attendance;
  }

  /**
   * Not coming: staff for the rest of the day, a competitor for the given
   * groups only. Only rows they haven't turned up for are tagged; groups
   * they were at keep their attendance.
   */
  async setNoShow(data: SetNoShowDto) {
    const isCompetitor = data.role === StaffRole.COMPETITOR;
    const count = await runInTransaction(this.prisma, async ({ db }) => {
      const updated = await db.staffActivity.updateManyAndReturn({
        where: {
          personId: data.personId,
          groupId: { in: data.groupIds },
          role: isCompetitor
            ? StaffRole.COMPETITOR
            : { not: StaffRole.COMPETITOR },
          status: StaffActivityStatus.ABSENT,
        },
        data: { noShow: data.noShow },
        select: { id: true },
      });
      await logChanges(db, {
        staffActivity: updated.map((activity) => activity.id),
      });
      return updated.length;
    });
    data.groupIds.forEach((groupId) =>
      this.appGateway.handleNewAttendance(groupId, data.personId),
    );
    return { count };
  }

  /** Puts a row back as it was, for undo */
  async restore(id: string, data: RestoreAttendanceDto) {
    await this.findActivity(id);
    const attendance = await this.updateLogged((db) =>
      db.staffActivity.update({
        where: { id },
        data: {
          status: data.status,
          leftEarly: data.leftEarly,
          noShow: data.noShow,
          replacedById: data.replacedById ?? null,
          ...tagsClearedBy(data.status),
        },
      }),
    );
    this.appGateway.handleNewAttendance(
      attendance.groupId,
      attendance.personId,
    );
    return attendance;
  }

  private async findActivity(id: string) {
    const activity = await this.prisma.staffActivity.findUnique({
      where: { id },
    });
    if (!activity) {
      throw new HttpException('Attendance not found', HttpStatus.NOT_FOUND);
    }
    return activity;
  }
}
