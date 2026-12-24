import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { activityName } from 'src/activityName';
import { isPhoneId, personWhereCardId } from 'src/phone-key/phoneKey';
import { WcaService } from 'src/wca/wca.service';
import { Assignment, Competition } from 'wcif-helpers';
import { getActivityInfoFromSchedule, getPersonFromWcif } from 'wcif-helpers';

import { logChanges } from '../change-log/changeLog';
import { DbService, runInTransaction, Tx } from '../db/db.service';
import { Prisma, StaffRole } from '../generated/prisma/client';
import { LIVE_LOOKUP_TTL_MS, TtlCache } from '../ttl-cache';
import { AddPersonDto } from './dto/addPerson.dto';
import { ChangeCompetingGroupDto } from './dto/changeCompetingGroup.dto';
import { UpdatePersonDto } from './dto/updatePerson.dto';

@Injectable()
export class PersonService {
  constructor(
    private readonly prisma: DbService,
    private readonly wcaService: WcaService,
  ) {}

  private readonly personsByCardId = new TtlCache<
    string,
    Awaited<ReturnType<PersonService['getPersonByCardId']>>
  >(LIVE_LOOKUP_TTL_MS);

  async getPersons(
    page: number,
    pageSize: number,
    search?: string,
    registrantId?: number,
    withoutCardAssigned?: boolean,
    cardId?: string,
    onlyNewcomers?: boolean,
    onlyNotCheckedIn?: boolean,
    onlyFirstFKMTimeCompetition?: boolean,
  ) {
    // Each filter narrows the list on its own, so they combine the same way
    // with or without a search term
    const conditions: Prisma.PersonWhereInput[] = [];
    if (search) {
      conditions.push({
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { wcaId: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    if (registrantId) {
      conditions.push({ registrantId });
    }
    if (cardId) {
      conditions.push({ cardId });
    }
    if (withoutCardAssigned) {
      conditions.push({
        OR: [{ cardId: null }, { cardId: '' }, { cardId: '0' }],
      });
    }
    if (onlyNewcomers) {
      conditions.push({ wcaId: null, canCompete: true });
    }
    if (onlyNotCheckedIn) {
      conditions.push({ checkedInAt: null });
    }
    if (onlyFirstFKMTimeCompetition) {
      // People whose counts the cloud hasn't sent aren't known to be new
      conditions.push({
        fkmTimeHistory: {
          is: { competed: 0, judged: 0, scrambled: 0, ran: 0 },
        },
      });
    }
    const whereParams: Prisma.PersonWhereInput = { AND: conditions };

    const persons = await this.prisma.person.findMany({
      skip: (page - 1) * pageSize,
      take: pageSize,
      where: whereParams,
      // People added on site have no registrant id, so id breaks the tie;
      // without it Postgres may order them differently on each page
      orderBy: [{ registrantId: 'asc' }, { id: 'asc' }],
      include: {
        _count: { select: { phoneKeys: true } },
        fkmTimeHistory: { omit: { personId: true } },
      },
    });
    const totalPersons = await this.prisma.person.count({
      where: whereParams,
    });
    const personsWithCardAssigned = await this.prisma.person.count({
      where: {
        NOT: [
          {
            cardId: {
              equals: null,
            },
          },
          {
            cardId: {
              equals: '',
            },
          },
          {
            cardId: {
              equals: '0',
            },
          },
        ],
      },
    });
    return {
      data: persons.map(({ _count, ...person }) => ({
        ...person,
        hasPhone: _count.phoneKeys > 0,
      })),
      count: totalPersons,
      personsWithCardAssigned,
    };
  }

  async getAllPersons(withoutCardAssigned?: boolean, search?: string) {
    const whereParams = {};
    if (withoutCardAssigned && search) {
      whereParams['AND'] = [
        {
          OR: [
            {
              cardId: {
                equals: null,
              },
            },
            {
              cardId: {
                equals: '',
              },
            },
            {
              cardId: {
                equals: '0',
              },
            },
          ],
        },
        {
          OR: [
            {
              name: {
                contains: search,
                mode: 'insensitive',
              },
            },
            {
              wcaId: {
                contains: search,
                mode: 'insensitive',
              },
            },
          ],
        },
      ];
    } else if (!withoutCardAssigned && search) {
      whereParams['OR'] = [
        {
          name: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          wcaId: {
            contains: search,
            mode: 'insensitive',
          },
        },
      ];
    } else if (withoutCardAssigned && !search) {
      whereParams['OR'] = [
        {
          cardId: {
            equals: null,
          },
        },
        {
          cardId: {
            equals: '',
          },
        },
        {
          cardId: {
            equals: '0',
          },
        },
      ];
    }

    return this.prisma.person.findMany({
      where: whereParams,
      orderBy: {
        registrantId: 'asc',
      },
    });
  }

  async checkIn(personId: string, data: UpdatePersonDto) {
    rejectPhoneId(data.cardId);
    try {
      await runInTransaction(this.prisma, async ({ db }) => {
        await db.person.update({
          where: { id: personId },
          data: {
            checkedInAt: new Date(),
            cardId: data.cardId,
          },
        });
        await logChanges(db, { person: [personId] });
      });
      this.personsByCardId.clear();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new HttpException(
            {
              message: 'Card already assigned',
            },
            409,
          );
        }
      }
      throw e;
    }
    const checkedInPersonsCount = await this.prisma.person.count({
      where: {
        checkedInAt: {
          not: null,
        },
      },
    });
    const totalPersonsCount = await this.prisma.person.count();
    return {
      message: 'Checked in successfully',
      checkedInPersonsCount,
      totalPersonsCount,
    };
  }

  /** Reverts a check-in; also clears the card when it was assigned then */
  async undoCheckIn(personId: string, removeCard: boolean) {
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.person.update({
        where: { id: personId },
        data: {
          checkedInAt: null,
          ...(removeCard ? { cardId: null } : {}),
        },
      });
      await logChanges(db, { person: [personId] });
    });
    this.personsByCardId.clear();
  }

  async checkedInCount() {
    const checkedInPersonsCount = await this.prisma.person.count({
      where: {
        checkedInAt: {
          not: null,
        },
      },
    });
    const totalPersonsCount = await this.prisma.person.count();
    const personsWhoDidNotCheckIn = await this.prisma.person.findMany({
      where: {
        checkedInAt: {
          equals: null,
        },
      },
      select: {
        id: true,
        name: true,
        registrantId: true,
        wcaId: true,
        cardId: true,
        canCompete: true,
        countryIso2: true,
      },
    });
    return {
      checkedInPersonsCount,
      totalPersonsCount,
      personsWhoDidNotCheckIn,
    };
  }

  async getPersonsWithoutCardAssigned() {
    const count = await this.prisma.person.count({
      where: {
        OR: [
          {
            cardId: {
              equals: null,
            },
          },
          {
            cardId: {
              equals: '',
            },
          },
          {
            cardId: {
              equals: '0',
            },
          },
        ],
      },
    });
    return {
      count,
    };
  }

  async updatePerson(id: string, data: UpdatePersonDto) {
    if (data.cardId === undefined) {
      throw new HttpException('cardId is required', HttpStatus.BAD_REQUEST);
    }
    const cardId = data.cardId ? data.cardId.toString() : null;
    rejectPhoneId(cardId);
    try {
      // Card ids stay out of the change log, so this is not logged
      await this.prisma.person.update({
        where: { id },
        data: {
          cardId,
        },
      });
      this.personsByCardId.clear();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new HttpException(
            {
              message: 'This card is already assigned to someone else',
            },
            409,
          );
        }
      }
      throw e;
    }
    return {
      message: 'Person updated',
    };
  }

  async getPersonById(id: string) {
    const person = await this.prisma.person.findFirst({
      where: {
        id,
      },
      select: {
        id: true,
        registrantId: true,
        wcaId: true,
        name: true,
        countryIso2: true,
        gender: true,
        canCompete: true,
        fkmTimeHistory: { omit: { personId: true } },
        phoneKeys: {
          select: { id: true, source: true, createdAt: true, lastUsedAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!person) throw new HttpException('Person not found', 404);
    return person;
  }

  async getPersonByCardId(cardId: string, tx?: Tx) {
    return (tx?.db ?? this.prisma).person.findFirst({
      where: personWhereCardId(cardId.toString()),
      select: {
        id: true,
        registrantId: true,
        wcaId: true,
        cardId: true,
        name: true,
        countryIso2: true,
        gender: true,
        canCompete: true,
        avatarUrl: true,
      },
    });
  }

  /** getPersonByCardId, cached for live solving updates */
  async getPersonByCardIdCached(cardId: string) {
    return this.personsByCardId.getOrLoad(cardId, () =>
      this.getPersonByCardId(cardId),
    );
  }

  /** Clears getPersonByCardIdCached after people are changed elsewhere */
  invalidateCardCache() {
    this.personsByCardId.clear();
  }

  async addPerson(data: AddPersonDto) {
    rejectPhoneId(data.cardId);
    if (data.canCompete && !data.countryIso2) {
      throw new HttpException(
        {
          message: 'Country is required',
        },
        400,
      );
    }
    const person = await runInTransaction(this.prisma, async ({ db }) => {
      const created = await db.person.create({
        data: {
          name: data.name,
          wcaId: data.wcaId,
          countryIso2: data.countryIso2,
          cardId: data.cardId || null,
          canCompete: data.canCompete,
          gender: data.gender,
        },
      });
      await logChanges(db, { person: [created.id] });
      return created;
    });
    this.personsByCardId.clear();
    return person;
  }

  async getPersonInfoWithSensitiveData(cardId: string) {
    const person = await this.prisma.person.findFirst({
      where: personWhereCardId(cardId),
      select: {
        id: true,
        registrantId: true,
        wcaId: true,
        canCompete: true,
        cardId: true,
        name: true,
        countryIso2: true,
        checkedInAt: true,
      },
    });
    if (!person) {
      throw new HttpException(
        {
          message: 'Competitor not found',
          shouldResetTime: false,
        },
        404,
      );
    }
    return person;
  }

  /**
   * Puts a competitor with no group in the round into one, e.g. someone who
   * advanced because another competitor withdrew. Like changeCompetingGroup,
   * the assignment goes into the WCIF first, so the next sync keeps it.
   */
  async addCompetingGroup(userId: string, personId: string, groupId: string) {
    const roundId = groupId.split('-g')[0];
    const existing = await this.prisma.staffActivity.findFirst({
      where: {
        personId,
        role: StaffRole.COMPETITOR,
        groupId: { startsWith: `${roundId}-g` },
      },
    });
    if (existing) {
      throw new HttpException('They already have a group in this round', 409);
    }
    const person = await this.prisma.person.findUnique({
      where: { id: personId },
    });
    if (!person?.registrantId) {
      throw new HttpException('Competitor not found in the WCIF', 404);
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.wcaUserId || !user.wcaAccessToken) {
      throw new HttpException('Sign in with WCA to change groups', 403);
    }
    const competition = await this.prisma.competition.findFirstOrThrow();
    const wcif: Competition = await this.wcaService.getWcif(
      competition.wcaId,
      user.wcaAccessToken,
    );
    const personInfo = getPersonFromWcif(person.registrantId, wcif);
    const activity = getActivityInfoFromSchedule(groupId, wcif);
    if (!personInfo || !activity) {
      throw new HttpException('Group or competitor not in the WCIF', 404);
    }
    const response = await this.wcaService.patchWcif(
      competition.wcaId,
      {
        id: wcif.id,
        formatVersion: wcif.formatVersion,
        persons: [
          ...wcif.persons.filter((p) => p.registrantId !== person.registrantId),
          {
            ...personInfo,
            assignments: [
              ...personInfo.assignments,
              {
                activityId: activity.id,
                stationNumber: null,
                assignmentCode: 'competitor',
              },
            ],
          },
        ],
      },
      user.wcaAccessToken,
    );
    if (response.statusCode !== 200) {
      const error = response.error ?? response.message ?? 'Unknown WCA error';
      throw new HttpException(
        {
          message: 'The WCA rejected the WCIF update',
          error: typeof error === 'string' ? error : JSON.stringify(error),
        },
        response.statusCode || 500,
      );
    }
    await runInTransaction(this.prisma, async ({ db }) => {
      const created = await db.staffActivity.create({
        data: {
          personId,
          groupId,
          role: StaffRole.COMPETITOR,
          isAssigned: true,
        },
      });
      await logChanges(db, {
        staffActivity: [created.id],
        person: [personId],
      });
    });
    return { message: `Put in ${activityName(groupId)}` };
  }

  async changeCompetingGroup(userId: string, data: ChangeCompetingGroupDto) {
    const roundId = data.newGroupId.split('-g')[0];
    // The exact `${roundId}-g` prefix: a plain "contains 333-r1" also matches 333-r10
    const competingRows = await this.prisma.staffActivity.findMany({
      where: {
        groupId: { startsWith: `${roundId}-g` },
        personId: data.personId,
        role: StaffRole.COMPETITOR,
      },
      include: {
        person: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    const targetRow = competingRows.find(
      (row) => row.groupId === data.newGroupId,
    );
    // Move the assigned row: that is the group the schedule put them in. A
    // walk-in added on the Attendance page sits next to it and stays put.
    // Without an assignment, move the earliest walk-in outside the new group,
    // or, if their only row is already there, that one.
    const currentGroup =
      competingRows.find((row) => row.isAssigned) ??
      competingRows.find((row) => row.groupId !== data.newGroupId) ??
      targetRow;
    if (!currentGroup) {
      // Nothing to move: they were withdrawn from the round, or their walk-in
      // went with a deleted result, since the page was loaded. Re-creating a
      // row here would undo that; putting them in a group is addCompetingGroup.
      throw new HttpException(
        'They no longer have a group in this round. Refresh the page.',
        404,
      );
    }
    const overlappingAssignments = await this.prisma.staffActivity.findMany({
      where: {
        groupId: data.newGroupId,
        personId: data.personId,
      },
    });
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
    });
    if (!user?.wcaUserId || !user.wcaAccessToken) {
      throw new HttpException('You are not allowed to access WCIF', 403);
    }
    const competition = await this.prisma.competition.findFirstOrThrow();
    const wcif: Competition = await this.wcaService.getWcif(
      competition.wcaId,
      user.wcaAccessToken,
    );
    const { registrantId } = currentGroup.person;
    const personInfo =
      registrantId === null ? undefined : getPersonFromWcif(registrantId, wcif);
    const currentActivity = getActivityInfoFromSchedule(
      currentGroup.groupId,
      wcif,
    );
    const newActivity = getActivityInfoFromSchedule(data.newGroupId, wcif);
    // Moving them means rewriting their WCIF assignments, which needs all three
    if (!personInfo || !currentActivity || !newActivity) {
      throw new HttpException('Group or competitor not in the WCIF', 404);
    }
    const overlappingAssignmentsActivityIds: number[] = [];
    overlappingAssignments.map((oa) => {
      const activity = getActivityInfoFromSchedule(oa.groupId, wcif);
      if (activity) {
        overlappingAssignmentsActivityIds.push(activity.id);
      }
    });
    const filteredAssignments = personInfo.assignments.filter(
      (a: Assignment) =>
        a.activityId !== currentActivity.id &&
        !overlappingAssignmentsActivityIds.some((oa) => oa === a.activityId),
    );
    const newAssignments = [
      ...filteredAssignments,
      {
        activityId: newActivity.id,
        stationNumber: null,
        assignmentCode: 'competitor',
      },
    ];
    const newPerson = {
      ...personInfo,
      assignments: newAssignments,
    };
    const newPersons = wcif.persons.filter(
      (p) => p.registrantId !== newPerson.registrantId,
    );
    newPersons.push(newPerson);
    const newWcif = {
      id: wcif.id,
      formatVersion: wcif.formatVersion,
      persons: newPersons,
    };
    const response = await this.wcaService.patchWcif(
      competition.wcaId,
      newWcif,
      user.wcaAccessToken,
    );
    if (response.statusCode === 200) {
      await runInTransaction(this.prisma, async ({ db }) => {
        const overlapping = {
          personId: currentGroup.personId,
          groupId: data.newGroupId,
          role: { not: StaffRole.COMPETITOR },
        };
        const deleted = await db.staffActivity.findMany({
          where: overlapping,
          select: { id: true },
        });
        await db.staffActivity.deleteMany({ where: overlapping });
        const changed = [currentGroup.id, ...deleted.map((row) => row.id)];
        if (targetRow && targetRow.id !== currentGroup.id) {
          // They already have a row in the new group (a walk-in). Keep that
          // one, since it holds the attendance taken in that group, mark it
          // assigned, and drop the moved row: (person, group, role) is unique.
          await db.staffActivity.update({
            where: { id: targetRow.id },
            data: { isAssigned: true },
          });
          await db.staffActivity.delete({
            where: { id: currentGroup.id },
          });
          changed.push(targetRow.id);
        } else {
          await db.staffActivity.update({
            where: {
              id: currentGroup.id,
            },
            data: {
              groupId: data.newGroupId,
              isAssigned: true,
            },
          });
        }
        await logChanges(db, {
          staffActivity: changed,
          person: [currentGroup.personId],
        });
      });
      return {
        message: 'Successfully moved the competitor to another group',
      };
    } else {
      const error = response.error ?? response.message ?? 'Unknown WCA error';
      throw new HttpException(
        {
          message: 'The WCA rejected the WCIF update',
          error: typeof error === 'string' ? error : JSON.stringify(error),
        },
        response.statusCode || 500,
      );
    }
  }
}

/**
 * A phone's id is in the range card ids never reach. Lookups take it to the
 * phone's key, so saved as a card it would never match.
 */
const rejectPhoneId = (cardId: string | number | null | undefined) => {
  if (cardId != null && isPhoneId(String(cardId).trim())) {
    throw new HttpException(
      { code: 'PHONE_NOT_CARD', message: 'That is a phone, not a card' },
      HttpStatus.BAD_REQUEST,
    );
  }
};
