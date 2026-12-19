import { HttpException, Injectable } from '@nestjs/common';
import { activityName } from 'src/activityName';
import { logChanges } from 'src/change-log/changeLog';
import { publicPersonSelect } from 'src/constants';
import { DbService, runInTransaction } from 'src/db/db.service';

import { AttemptStatus, Prisma } from '../generated/prisma/client';
import { ManualIncidentDto } from './dto/manualIncident.dto';
import { NoteworthyIncidentDto } from './dto/noteworthyIncident.dto';
import { WarningDto } from './dto/warning.dto';

@Injectable()
export class IncidentService {
  constructor(private readonly prisma: DbService) {}

  async addAttemptAsNoteworthyIncident(attemptId: string, userId: string) {
    const attempt = await this.prisma.attempt.findUnique({
      where: { id: attemptId },
      include: {
        result: {
          include: {
            person: true,
          },
        },
      },
    });

    if (!attempt) {
      throw new HttpException('Attempt not found', 404);
    }

    const title = `${attempt.result.person.name} - ${activityName(attempt.result.roundId)}`;

    try {
      await runInTransaction(this.prisma, async ({ db }) => {
        const incident = await db.noteworthyIncident.create({
          data: {
            attempt: { connect: { id: attemptId } },
            title,
            description: attempt.comment,
            createdBy: { connect: { id: userId } },
          },
        });
        await logChanges(db, { noteworthyIncident: [incident.id] });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new HttpException(
            {
              message: 'This attempt is already marked as noteworthy',
            },
            409,
          );
        }
      }
    }
  }

  async getUnresolvedIncidents(roundId?: string) {
    return this.prisma.attempt.findMany({
      where: {
        status: AttemptStatus.UNRESOLVED,
        ...(roundId ? { result: { roundId } } : {}),
      },
      include: {
        judge: publicPersonSelect,
        device: true,
        result: {
          include: {
            person: publicPersonSelect,
          },
        },
      },
    });
  }

  async getIncidentsByRoundId(roundId: string) {
    return this.prisma.attempt.findMany({
      where: {
        status: {
          in: [
            AttemptStatus.UNRESOLVED,
            AttemptStatus.RESOLVED,
            AttemptStatus.EXTRA_GIVEN,
          ],
        },
        result: { roundId },
      },
      orderBy: { solvedAt: 'asc' },
      include: {
        judge: publicPersonSelect,
        device: true,
        result: {
          include: {
            person: publicPersonSelect,
          },
        },
      },
    });
  }

  /**
   * Everything incident-related for one person: device incidents on their own
   * attempts and on attempts they judged, manual incidents about them, and
   * noteworthy incidents saved from either kind of attempt.
   */
  async getIncidentsForPerson(personId: string) {
    const personAttempt = {
      OR: [{ result: { personId } }, { judgeId: personId }],
    };
    const [attempts, manual, noteworthy] = await Promise.all([
      this.prisma.attempt.findMany({
        where: {
          ...personAttempt,
          status: {
            in: [
              AttemptStatus.UNRESOLVED,
              AttemptStatus.RESOLVED,
              AttemptStatus.EXTRA_GIVEN,
            ],
          },
        },
        orderBy: { solvedAt: 'desc' },
        include: {
          judge: publicPersonSelect,
          updatedBy: {
            select: {
              id: true,
              fullName: true,
            },
          },
          device: true,
          result: {
            include: {
              person: publicPersonSelect,
            },
          },
        },
      }),
      this.prisma.manualIncident.findMany({
        where: { personId },
        orderBy: { createdAt: 'desc' },
        include: {
          person: publicPersonSelect,
          createdBy: {
            select: {
              id: true,
              fullName: true,
            },
          },
        },
      }),
      this.prisma.noteworthyIncident.findMany({
        where: { attempt: personAttempt },
        orderBy: { createdAt: 'desc' },
        include: {
          attempt: {
            include: {
              result: {
                include: {
                  person: publicPersonSelect,
                },
              },
            },
          },
          createdBy: {
            select: {
              id: true,
              fullName: true,
            },
          },
        },
      }),
    ]);
    return { attempts, manual, noteworthy };
  }

  async getResolvedIncidents(search?: string) {
    const whereParams = {};
    if (search) {
      whereParams['result'] = {
        person: {
          name: {
            contains: search,
            mode: 'insensitive',
          },
        },
      };
    }
    return this.prisma.attempt.findMany({
      where: {
        ...whereParams,
        status: {
          in: [AttemptStatus.RESOLVED, AttemptStatus.EXTRA_GIVEN],
        },
      },
      orderBy: {
        solvedAt: 'desc',
      },
      include: {
        judge: publicPersonSelect,
        updatedBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
        device: true,
        result: {
          include: {
            person: publicPersonSelect,
          },
        },
      },
    });
  }

  async getNoteworthyIncidents(search?: string) {
    const whereParams = {};
    if (search) {
      whereParams['OR'] = [
        {
          title: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          description: {
            contains: search,
            mode: 'insensitive',
          },
        },
      ];
    }
    return this.prisma.noteworthyIncident.findMany({
      where: whereParams,
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        attempt: {
          include: {
            result: {
              include: {
                person: publicPersonSelect,
              },
            },
          },
        },
        createdBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });
  }

  async getUnresolvedIncidentsCount() {
    const count = await this.prisma.attempt.count({
      where: { status: AttemptStatus.UNRESOLVED },
    });
    return {
      count,
    };
  }

  async createNoteworthyIncident(data: NoteworthyIncidentDto, userId: string) {
    return runInTransaction(this.prisma, async ({ db }) => {
      const incident = await db.noteworthyIncident.create({
        data: {
          title: data.title,
          description: data.description,
          createdBy: { connect: { id: userId } },
        },
      });
      await logChanges(db, { noteworthyIncident: [incident.id] });
      return incident;
    });
  }

  async updateNoteworthyIncident(id: string, data: NoteworthyIncidentDto) {
    return runInTransaction(this.prisma, async ({ db }) => {
      const incident = await db.noteworthyIncident.update({
        where: { id },
        data: {
          title: data.title,
          description: data.description,
        },
      });
      await logChanges(db, { noteworthyIncident: [id] });
      return incident;
    });
  }

  async deleteNoteworthyIncident(id: string) {
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.noteworthyIncident.delete({
        where: { id },
      });
      await logChanges(db, { noteworthyIncident: [id] });
    });
  }

  async getAllWarnings(search?: string) {
    const whereParams = {};
    if (search) {
      whereParams['OR'] = [
        {
          description: {
            contains: search,
            mode: 'insensitive',
          },
        },
      ];
    }
    return this.prisma.warning.findMany({
      where: whereParams,
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        person: publicPersonSelect,
        createdBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });
  }

  async getWarningsForPerson(personId: string) {
    return this.prisma.warning.findMany({
      where: { personId },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        createdBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });
  }

  async issueWarning(personId: string, data: WarningDto, userId: string) {
    return runInTransaction(this.prisma, async ({ db }) => {
      const warning = await db.warning.create({
        data: {
          description: data.description,
          person: { connect: { id: personId } },
          createdBy: { connect: { id: userId } },
        },
      });
      await logChanges(db, { warning: [warning.id] });
      return warning;
    });
  }

  async deleteWarning(id: string) {
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.warning.delete({
        where: { id },
      });
      await logChanges(db, { warning: [id] });
    });
  }

  async getManualIncidents(search?: string) {
    const whereParams = {};
    if (search) {
      whereParams['OR'] = [
        {
          description: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          person: {
            name: {
              contains: search,
              mode: 'insensitive',
            },
          },
        },
      ];
    }
    return this.prisma.manualIncident.findMany({
      where: whereParams,
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        person: publicPersonSelect,
        createdBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });
  }

  async createManualIncident(data: ManualIncidentDto, userId: string) {
    return runInTransaction(this.prisma, async ({ db }) => {
      const incident = await db.manualIncident.create({
        data: {
          person: { connect: { id: data.personId } },
          roundId: data.roundId,
          attempt: data.attempt,
          description: data.description,
          createdBy: { connect: { id: userId } },
        },
      });
      await logChanges(db, { manualIncident: [incident.id] });
      return incident;
    });
  }

  async updateManualIncident(id: string, data: ManualIncidentDto) {
    return runInTransaction(this.prisma, async ({ db }) => {
      const incident = await db.manualIncident.update({
        where: { id },
        data: {
          personId: data.personId,
          attempt: data.attempt,
          roundId: data.roundId,
          description: data.description,
        },
      });
      await logChanges(db, { manualIncident: [id] });
      return incident;
    });
  }

  async deleteManualIncident(id: string) {
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.manualIncident.delete({
        where: { id },
      });
      await logChanges(db, { manualIncident: [id] });
    });
  }
}
