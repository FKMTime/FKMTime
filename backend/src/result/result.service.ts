import {
  forwardRef,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { AppGateway } from 'src/app.gateway';
import {
  AttemptEditLogService,
  AttemptSnapshot,
} from 'src/attempt-edit-log/attempt-edit-log.service';
import { CompetitionService } from 'src/competition/competition.service';
import {
  delegateOnlyAttemptFields,
  DNF_VALUE,
  DNS_VALUE,
  publicPersonSelect,
  publicUserSelect,
} from 'src/constants';
import { ContestsService } from 'src/contests/contests.service';
import {
  DbService,
  INCLUDING_REMOVED,
  runInTransaction,
  Tx,
} from 'src/db/db.service';
import { StoredWcifService } from 'src/db/storedWcif.service';
import { isUnofficialEvent } from 'src/events';
import { H2hMatchService } from 'src/h2h/h2hMatch.service';
import { isH2hRound } from 'src/h2h/h2hRound';
import { IntegratedLiveService } from 'src/integrated-live/integratedLive.service';
import { PersonService } from 'src/person/person.service';
import { getOfficialResultsDestination } from 'src/results-destination';
import { LIVE_LOOKUP_TTL_MS, TtlCache } from 'src/ttl-cache';
import { getMaxAttempts, isCumulativeLimit } from 'src/wcif-helpers';
import { Competition as Wcif, TimeLimit } from 'wcif-helpers';
import {
  getNumberOfAttemptsForRound,
  getRoundInfoFromWcif,
} from 'wcif-helpers';

import { AttendanceService } from '../attendance/attendance.service';
import { resultDeletionChanges } from '../change-log/cascades';
import { logChanges } from '../change-log/changeLog';
import {
  Attempt,
  AttemptStatus,
  AttemptType,
  SendingResultsFrequency,
  StaffActivityStatus,
  StaffRole,
} from '../generated/prisma/client';
import { WcaService } from '../wca/wca.service';
import { AssignDnsDto } from './dto/assignDns.dto';
import { CheckIfAttemptEnteredDto } from './dto/checkIfAttemptEntered.dto';
import { DoubleCheckDto } from './dto/doubleCheck.dto';
import {
  attemptTimeWithPenalty,
  getAttemptPosition,
  getAttemptsToVoid,
  getAttemptsWaitingForExtra,
  getCountingAttempts,
  getNextExtraNumber,
  getSingleAndAverage,
  getSortedExtraAttempts,
  getSortedStandardAttempts,
  toAttemptResult,
} from './helpers';
import {
  PersonalBest,
  personalBestBefore,
  WcifPersonalBest,
} from './personalBest';
import { getEligibleRegistrantIds } from './roundEntrants';
import { careerOf, RoundPersonalBest } from './roundPersonalBests';
import { getStaffingWarnings, StaffingWarning } from './staffingWarnings';
import {
  classifyResult,
  getCompetitorGroups,
  getMissingAttemptNumbers,
  isCompetitorGroupRunning,
  isRoundOver,
  UnfinishedReason,
} from './unfinishedScorecards';

/** A scorecard double check can't confirm yet, and why (SPEC-020) */
export interface UnfinishedScorecard {
  reason: UnfinishedReason;
  groupId: string | null;
  missingAttemptNumbers: number[];
  cumulativeLimit: { used: number | null; remaining: number | null } | null;
}

const liveRoundKey = (personId: string, roundId: string) =>
  `${personId}:${roundId}`;

@Injectable()
export class ResultService {
  /** Counted attempts per person and round, for live solving (SPEC-017) */
  private readonly liveRoundAttempts = new TtlCache<string, number[]>(
    LIVE_LOOKUP_TTL_MS,
  );
  /** Personal bests before a round, per person and round (SPEC-017) */
  private readonly livePersonalBests = new TtlCache<string, PersonalBest>(
    LIVE_LOOKUP_TTL_MS,
  );

  constructor(
    private readonly prisma: DbService,
    private readonly appGateway: AppGateway,
    private readonly attendanceService: AttendanceService,
    private readonly wcaService: WcaService,
    private readonly contestsService: ContestsService,
    private readonly personService: PersonService,
    private readonly attemptEditLogService: AttemptEditLogService,
    @Inject(forwardRef(() => IntegratedLiveService))
    private readonly integratedLiveService: IntegratedLiveService,
    @Inject(forwardRef(() => CompetitionService))
    private readonly competitionService: CompetitionService,
    private readonly storedWcif: StoredWcifService,
    private readonly h2hMatchService: H2hMatchService,
  ) {}

  /**
   * A competitor's attempts that count in a round so far, as WCA encodes them
   * (centiseconds with the +2 added, -1 DNF, -2 DNS), for the live solving
   * board's solves and forecast (SPEC-017). Called for every station packet,
   * so it is cached; entering an attempt from a station drops the entry, and
   * the TTL covers edits made in the panel.
   */
  async getLiveRoundAttempts(personId: string, roundId: string) {
    return this.liveRoundAttempts.getOrLoad(
      liveRoundKey(personId, roundId),
      async () => {
        const result = await this.prisma.result.findUnique({
          where: { personId_roundId: { personId, roundId } },
          include: { attempts: true },
        });
        if (!result) return [];
        return getCountingAttempts(result.attempts).map(toAttemptResult);
      },
    );
  }

  forgetLiveRoundAttempts(personId: string, roundId: string) {
    this.liveRoundAttempts.delete(liveRoundKey(personId, roundId));
  }

  /**
   * A competitor's personal best before a round, for the live boards' PR
   * tags (SPEC-017): the WCIF's, lowered by the event's earlier rounds here.
   * Called for every station packet, so it is cached like the attempts;
   * earlier rounds are closed by the time this one runs.
   */
  async getLivePersonalBest(
    personId: string,
    registrantId: number | null,
    roundId: string,
    wcif: Wcif,
  ) {
    return this.livePersonalBests.getOrLoad(
      liveRoundKey(personId, roundId),
      async () => {
        const earlier = await this.prisma.result.findMany({
          where: {
            personId,
            eventId: roundId.split('-r')[0],
            roundId: { not: roundId },
          },
          include: { attempts: true },
        });
        return this.personalBestBeforeRound(
          registrantId,
          roundId,
          earlier,
          wcif,
        );
      },
    );
  }

  /** `results` are the competitor's other rounds of the same event */
  private personalBestBeforeRound(
    registrantId: number | null,
    roundId: string,
    results: { roundId: string; attempts: Attempt[] }[],
    wcif: Wcif,
  ) {
    const [eventId, roundNumber] = roundId.split('-r');
    const earlierRounds = results.flatMap((result) => {
      const round = getRoundInfoFromWcif(result.roundId, wcif);
      const isEarlier =
        parseInt(result.roundId.split('-r')[1]) < parseInt(roundNumber);
      if (!round || !isEarlier) return [];
      return [
        getSingleAndAverage(
          getCountingAttempts(result.attempts).map(toAttemptResult),
          round.format,
        ),
      ];
    });
    const person = wcif.persons.find(
      (p) => registrantId !== null && p.registrantId === registrantId,
    );
    return personalBestBefore(
      person?.personalBests as WcifPersonalBest[] | undefined,
      eventId,
      earlierRounds,
    );
  }

  /**
   * Everyone in a round, those who haven't started it included, with their
   * bests before it and what they did before this competition. Someone whose
   * result in the round was removed is no longer in it.
   */
  async getRoundPersonalBests(roundId: string): Promise<RoundPersonalBest[]> {
    const wcif = await this.storedWcif.get();
    if (!wcif || !getRoundInfoFromWcif(roundId, wcif)) return [];
    const people = await this.prisma.person.findMany({
      where: {
        OR: [
          { registrantId: { in: getEligibleRegistrantIds(roundId, wcif) } },
          { results: { some: { roundId } } },
        ],
        NOT: { results: { some: { roundId, removedAt: { not: null } } } },
      },
      select: {
        ...publicPersonSelect.select,
        wcaUserId: true,
        wcaCareer: true,
        results: {
          where: {
            eventId: roundId.split('-r')[0],
            roundId: { not: roundId },
            removedAt: null,
          },
          select: { roundId: true, attempts: true },
        },
      },
      orderBy: { name: 'asc' },
    });
    return people.map(({ wcaUserId, wcaCareer, results, ...person }) => ({
      person,
      personalBest: this.personalBestBeforeRound(
        person.registrantId,
        roundId,
        results,
        wcif,
      ),
      career: careerOf(person.wcaId, wcaUserId, wcaCareer),
    }));
  }

  /** Results as anyone may read them, the public results page included */
  resultsInclude = {
    person: publicPersonSelect,
    attempts: {
      omit: delegateOnlyAttemptFields,
      include: {
        judge: publicPersonSelect,
        scrambler: publicPersonSelect,
        device: true,
      },
    },
  };

  /** Results for delegate pages, with their notes and timer details */
  delegateResultsInclude = {
    person: publicPersonSelect,
    attempts: {
      include: {
        judge: publicPersonSelect,
        scrambler: publicPersonSelect,
        device: true,
      },
    },
  };

  attemptsInclude = {
    judge: publicPersonSelect,
    scrambler: publicPersonSelect,
    result: {
      include: {
        person: publicPersonSelect,
      },
    },
  };

  async getAllResultsByRound(roundId: string, search?: string) {
    const whereParams = {
      roundId: roundId,
    };

    if (search) {
      whereParams['OR'] = [
        {
          person: {
            name: {
              contains: search,
              mode: 'insensitive',
            },
          },
        },
        {
          person: {
            wcaId: {
              contains: search,
              mode: 'insensitive',
            },
          },
        },
      ];
      if (!isNaN(parseInt(search))) {
        whereParams['OR'].push({
          person: {
            registrantId: parseInt(search),
          },
        });
      }
    }
    return this.prisma.result.findMany({
      where: whereParams,
      orderBy: {
        updatedAt: 'desc',
      },
      include: this.resultsInclude,
    });
  }

  /**
   * Regulation 9t: the competitor would not have reached this round, so the
   * result is kept but counts nowhere. Restoring brings it back unchanged.
   */
  async removeResult(id: string, reason: string | undefined, userId: string) {
    const result = await this.prisma.result.findUnique({
      where: { id },
      include: { attempts: { select: { status: true } } },
    });
    if (!result) throw new HttpException('Result not found', 404);
    if (result.removedAt) {
      throw new HttpException('This result is already removed', 409);
    }
    if (+result.roundId.split('-r')[1] === 1) {
      throw new HttpException(
        'A first-round result has no round to advance from',
        400,
      );
    }
    if (result.attempts.some((a) => a.status === AttemptStatus.UNRESOLVED)) {
      throw new HttpException('Resolve the open incident first', 409);
    }
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.result.update({
        where: { id },
        data: {
          removedAt: new Date(),
          removedBy: { connect: { id: userId } },
          removedReason: reason,
        },
      });
      await logChanges(db, { result: [id] });
    });
    await this.sendScorecardUnlessNever(id);
    this.appGateway.handleResultEntered(result.roundId);
    // The removed competitor no longer holds their group back
    this.competitionService.requestGroupChangeCheck(result.roundId);
    return { message: 'Result removed' };
  }

  async bringBackResult(id: string) {
    const result = await this.prisma.result.findUnique({
      where: { id },
      include: { removedByRulingOf: { select: { roundId: true } } },
    });
    if (!result) throw new HttpException('Result not found', 404);
    if (!result.removedAt) {
      throw new HttpException('This result is not removed', 409);
    }
    if (result.removedByRulingOf) {
      throw new HttpException(
        `Restore the DNF ruling in round ${result.removedByRulingOf.roundId.split('-r')[1]} instead`,
        409,
      );
    }
    await runInTransaction(this.prisma, async ({ db }) => {
      await db.result.update({
        where: { id },
        data: this.notRemoved,
      });
      await logChanges(db, { result: [id] });
    });
    await this.sendScorecardUnlessNever(id);
    this.appGateway.handleResultEntered(result.roundId);
    return { message: 'Result brought back' };
  }

  notRemoved = {
    removedAt: null,
    removedBy: { disconnect: true },
    removedReason: null,
    removedByRulingOf: { disconnect: true },
  };

  /** A failed send is logged; the change itself already happened */
  async sendScorecardUnlessNever(resultId: string) {
    const competition = await this.prisma.competition.findFirstOrThrow();
    if (competition.sendingResultsFrequency === SendingResultsFrequency.NEVER) {
      return;
    }
    try {
      await this.sendResult(resultId);
    } catch (e) {
      console.error(e);
    }
  }

  async deleteResultById(id: string) {
    const result = await this.prisma.result.findUnique({
      where: {
        id: id,
      },
      include: {
        person: { select: { wcaRegistrationId: true } },
        attempts: { select: { id: true } },
      },
    });
    if (!result) {
      throw new HttpException('Result not found', 404);
    }
    await this.h2hMatchService.assertNotRaced(
      this.prisma,
      result.attempts.map((attempt) => attempt.id),
      'This result',
    );
    // The exact `${roundId}-g` prefix: "333-r1" alone also matches 333-r10
    const competingActivities = await this.prisma.staffActivity.findMany({
      where: {
        personId: result.personId,
        role: StaffRole.COMPETITOR,
        groupId: { startsWith: `${result.roundId}-g` },
      },
    });
    // Only unassigned activities are deleted: no person's groups change
    await runInTransaction(this.prisma, async ({ db }) => {
      for (const activity of competingActivities) {
        if (activity.isAssigned) {
          await db.staffActivity.update({
            where: {
              id: activity.id,
            },
            data: {
              status: StaffActivityStatus.ABSENT,
            },
          });
        } else {
          await db.staffActivity.delete({
            where: {
              id: activity.id,
            },
          });
        }
      }
      await logChanges(db, {
        staffActivity: competingActivities.map((activity) => activity.id),
      });
    });
    await this.queueIntegratedLiveClears([result]);
    return runInTransaction(this.prisma, async ({ db }) => {
      const changes = await resultDeletionChanges(db, [id]);
      const deleted = await db.result.delete({
        where: {
          id: id,
        },
      });
      await logChanges(db, changes);
      return deleted;
    });
  }

  /** Only delegates see results removed under Regulation 9t */
  async getAllResultsByPerson(personId: string, includeRemoved = false) {
    return this.prisma.result.findMany({
      where: {
        personId: personId,
        ...(includeRemoved && INCLUDING_REMOVED),
      },
      include: {
        person: publicPersonSelect,
        attempts: {
          omit: delegateOnlyAttemptFields,
          include: {
            judge: publicPersonSelect,
            device: true,
          },
        },
      },
    });
  }

  async getResultById(id: string) {
    const result = await this.prisma.result.findUnique({
      where: {
        id: id,
      },
      include: {
        person: publicPersonSelect,
        doubleCheckedBy: publicUserSelect,
        removedBy: publicUserSelect,
        removedByRulingOf: { select: { id: true, roundId: true } },
        attempts: {
          include: {
            judge: publicPersonSelect,
            scrambler: publicPersonSelect,
            updatedBy: {
              select: {
                id: true,
                fullName: true,
              },
            },
            device: true,
            h2hPointAsA: { select: { id: true } },
            h2hPointAsB: { select: { id: true } },
            h2hExtraAsA: { select: { id: true } },
            h2hExtraAsB: { select: { id: true } },
          },
        },
      },
    });
    if (!result) {
      throw new HttpException('Result not found', HttpStatus.NOT_FOUND);
    }

    const remainingAndUsedCumulativeLimit =
      await this.getRemainingAndUsedCumulativeLimit(id);

    const staffingChecks = await this.getStaffingChecks(result.roundId);
    const warningsByAttempt = new Map(
      staffingChecks.map((attempt) => [attempt.id, attempt.staffingWarnings]),
    );

    return {
      ...result,
      attempts: result.attempts.map(
        ({
          h2hPointAsA,
          h2hPointAsB,
          h2hExtraAsA,
          h2hExtraAsB,
          ...attempt
        }) => ({
          ...attempt,
          staffingWarnings: warningsByAttempt.get(attempt.id) ?? [],
          // An attempt on a head-to-head point gets its extra on the point
          h2hPointId: (h2hPointAsA ?? h2hPointAsB)?.id ?? null,
          // Replaced by an extra on a point: it can't get another
          h2hReplaced: (h2hExtraAsA ?? h2hExtraAsB) !== null,
        }),
      ),
      remainingAndUsedCumulativeLimit,
    };
  }

  /**
   * What the Enter scorecard page shows for a competitor. Only reads: with no
   * result yet it returns an unsaved one (id null), so picking or typing a
   * competitor leaves no empty result in Double check or Missing competitors.
   * Saving the scorecard creates the result.
   */
  async getResultForScorecard(personId: string, roundId: string) {
    const result = await this.prisma.result.findUnique({
      where: { personId_roundId: { personId, roundId } },
      include: {
        person: publicPersonSelect,
        attempts: {
          include: {
            judge: publicPersonSelect,
            device: true,
          },
        },
      },
    });
    if (result?.removedAt) {
      throw new HttpException(
        'Removed from this round (Regulation 9t)',
        HttpStatus.CONFLICT,
      );
    }
    if (result) return result;

    const person = await this.prisma.person.findUnique({
      where: { id: personId },
      ...publicPersonSelect,
    });
    if (!person) {
      throw new HttpException('Competitor not found', HttpStatus.NOT_FOUND);
    }
    return {
      id: null,
      eventId: roundId.split('-')[0],
      roundId,
      person,
      attempts: [],
    };
  }

  /** Whoever enters an attempt: a removed result takes no more (Regulation 9t) */
  async getResultOrCreate(personId: string, roundId: string) {
    const result = await this.getResultOrCreateIncludingRemoved(
      personId,
      roundId,
    );
    if (result.removedAt) {
      throw new HttpException(
        'Removed from this round (Regulation 9t)',
        HttpStatus.CONFLICT,
      );
    }
    return result;
  }

  /** In a caller's transaction, the caller logs the result */
  async getResultOrCreateIncludingRemoved(
    personId: string,
    roundId: string,
    tx?: Tx,
  ) {
    if (!tx) {
      return runInTransaction(this.prisma, async (own) => {
        const existed = await own.db.result.count({
          where: { personId, roundId, ...INCLUDING_REMOVED },
        });
        const result = await this.getResultOrCreateIncludingRemoved(
          personId,
          roundId,
          own,
        );
        if (existed === 0) await logChanges(own.db, { result: [result.id] });
        return result;
      });
    }
    return tx.db.result.upsert({
      where: {
        personId_roundId: {
          personId: personId,
          roundId: roundId,
        },
      },
      update: {},
      create: {
        person: {
          connect: {
            id: personId,
          },
        },
        eventId: roundId.split('-')[0],
        roundId: roundId,
      },
      include: {
        person: publicPersonSelect,
        attempts: {
          include: {
            judge: publicPersonSelect,
            device: true,
          },
        },
      },
    });
  }

  async checkIfAttemptEntered(data: CheckIfAttemptEnteredDto) {
    const attempt = await this.prisma.attempt.findFirst({
      where: {
        sessionId: data.sessionId,
        device: {
          espId: data.espId,
        },
      },
    });
    return !!attempt;
  }

  /**
   * Sends one competitor's scorecard where the competition's results go:
   * Cubing Contests for unofficial events, otherwise the destination the
   * WCA website's scoretaking setting gives (SPEC-006)
   */
  async sendResult(resultId: string) {
    const found = await this.getResultById(resultId);
    // A removed result's times come off the public results
    const result = found.removedAt ? { ...found, attempts: [] } : found;
    const competition = await this.prisma.competition.findFirstOrThrow({
      omit: { wcif: true },
    });
    if (isUnofficialEvent(result.eventId)) {
      if (!competition.cubingContestsToken) {
        return {
          message: 'Cubing Contests token not found',
          status: 404,
          error: true,
        };
      }
      return await this.contestsService.enterWholeScorecardToCubingContests(
        result,
      );
    }
    if (isH2hRound(result.roundId, await this.storedWcif.getOrThrow())) {
      return this.h2hNotSentReply();
    }
    switch (getOfficialResultsDestination(competition)) {
      case 'WCA_LIVE':
        return await this.wcaService.enterWholeScorecardToWcaLive(result);
      case 'WCA_INTEGRATED_LIVE':
        // Sent in a batch within seconds, within the WCA's rate limit
        await this.integratedLiveService.markDirty([resultId]);
        return { message: 'Queued for WCA Integrated Live Results' };
      default:
        return this.notSentReply();
    }
  }

  /** Sends a whole round, the same way as sendResult */
  async sendRound(roundId: string) {
    const competition = await this.prisma.competition.findFirstOrThrow();
    const results = await this.getAllResultsByRound(roundId);
    if (isUnofficialEvent(roundId.split('-')[0])) {
      if (!competition.cubingContestsToken) {
        throw new HttpException('Cubing Contests token not found', 404);
      }
      return await this.contestsService.enterRoundToCubingContests(results);
    }
    if (isH2hRound(roundId, JSON.parse(JSON.stringify(competition.wcif)))) {
      return this.h2hNotSentReply();
    }
    switch (getOfficialResultsDestination(competition)) {
      case 'WCA_LIVE':
        return await this.wcaService.enterRoundToWcaLive(roundId, results);
      case 'WCA_INTEGRATED_LIVE':
        return await this.integratedLiveService.sendRoundNow(roundId);
      default:
        return this.notSentReply();
    }
  }

  /** Before deleting results: their copies on the WCA have to be emptied */
  private async queueIntegratedLiveClears(
    results: {
      roundId: string;
      person: { wcaRegistrationId: number | null };
    }[],
  ) {
    const competition = await this.prisma.competition.findFirstOrThrow();
    if (getOfficialResultsDestination(competition) !== 'WCA_INTEGRATED_LIVE') {
      return;
    }
    for (const result of results) {
      await this.integratedLiveService.queueClear(
        result.roundId,
        result.person.wcaRegistrationId,
      );
    }
  }

  /**
   * Neither WCA Live nor the WCA's own live results take head-to-head rounds;
   * the WCA website imports them from a CSV instead (SPEC-001)
   */
  private h2hNotSentReply() {
    return {
      message: 'Head-to-head rounds are not sent to live results',
      sent: false,
    };
  }

  private notSentReply() {
    return {
      message: 'Official results are not sent anywhere for this competition',
      sent: false,
    };
  }

  async restartGroup(groupId: string) {
    const staffActivity =
      await this.attendanceService.getAttendanceByGroupId(groupId);
    const competitors = staffActivity.filter(
      (activity) =>
        activity.status === StaffActivityStatus.PRESENT &&
        activity.role === StaffRole.COMPETITOR,
    );
    const roundId = groupId.split('-g')[0];
    const results = await this.prisma.result.findMany({
      where: {
        personId: {
          in: competitors.map((competitor) => competitor.personId),
        },
        roundId: roundId,
      },
      include: {
        person: { select: { wcaRegistrationId: true } },
        attempts: { select: { id: true } },
      },
    });
    await this.h2hMatchService.assertNotRaced(
      this.prisma,
      results.flatMap((result) => result.attempts.map((a) => a.id)),
      'The group',
    );
    // A no-show is about the day, so it outlives the restart
    await runInTransaction(this.prisma, async ({ db }) => {
      const reset = await db.staffActivity.updateManyAndReturn({
        where: {
          groupId: groupId,
        },
        data: {
          status: StaffActivityStatus.ABSENT,
          leftEarly: false,
          replacedById: null,
        },
        select: { id: true },
      });
      await logChanges(db, {
        staffActivity: reset.map((activity) => activity.id),
      });
    });
    await this.queueIntegratedLiveClears(results);
    await runInTransaction(this.prisma, async ({ db }) => {
      const resultIds = results.map((result) => result.id);
      const changes = await resultDeletionChanges(db, resultIds);
      await db.result.deleteMany({
        where: {
          id: {
            in: resultIds,
          },
        },
      });
      await logChanges(db, changes);
    });
    await this.sendRound(roundId);
  }

  /**
   * Why a result's remaining attempts can't become DNS, or null. From double
   * check (`strict`) a result waiting for an extra or with an open incident
   * is refused too: someone has to look at it first (SPEC-020).
   */
  private dnsRefusal(
    attempts: Attempt[],
    roundId: string,
    wcif: Wcif,
    strict: boolean,
  ): string | null {
    // A head-to-head round has no fixed number of attempts to fill
    if (isH2hRound(roundId, wcif)) {
      return 'Head-to-head rounds have no remaining attempts: each point is played in its match';
    }
    if (strict) {
      const reason = classifyResult(attempts, {
        maxAttempts: 0,
        isGroupRunning: false,
      });
      if (reason === 'unresolved') return 'An attempt is still unresolved';
      if (reason === 'extraWaiting') return 'An extra is still waiting';
    }
    // A result made only of DNS is not a valid result: delete it instead
    if (
      !getSortedStandardAttempts(attempts).some(
        (attempt) => attempt.penalty !== DNS_VALUE,
      )
    ) {
      return 'Cannot assign DNS to every attempt, delete the result instead';
    }
    const roundInfo = getRoundInfoFromWcif(roundId, wcif);
    const missing = getMissingAttemptNumbers(
      attempts,
      getMaxAttempts(roundInfo?.format ?? ''),
      roundInfo?.cutoff,
    );
    return missing.length === 0 ? 'No attempts left' : null;
  }

  /**
   * Creates DNS attempts up to the round's format, or up to the cutoff while
   * the competitor hasn't made it: a DNS never does, so the result is then
   * finished. Returns the attempt numbers filled.
   */
  private async fillRemainingWithDns(
    tx: Tx,
    resultId: string,
    attempts: Attempt[],
    roundId: string,
    wcif: Wcif,
    userId: string | null,
    now: Date,
  ) {
    const roundInfo = getRoundInfoFromWcif(roundId, wcif);
    const missing = getMissingAttemptNumbers(
      attempts,
      getMaxAttempts(roundInfo?.format ?? ''),
      roundInfo?.cutoff,
    );
    for (const attemptNumber of missing) {
      const dns = {
        status: AttemptStatus.STANDARD,
        penalty: DNS_VALUE,
        solvedAt: now,
        value: 0,
      };
      // A scrambled attempt never solved keeps its row and becomes the DNS
      const unsolved = getSortedStandardAttempts(attempts).find(
        (a) => a.attemptNumber === attemptNumber,
      );
      const saved = unsolved
        ? await tx.db.attempt.update({ where: { id: unsolved.id }, data: dns })
        : await tx.db.attempt.create({
            data: {
              ...dns,
              attemptNumber,
              type: AttemptType.STANDARD_ATTEMPT,
              result: { connect: { id: resultId } },
            },
          });
      await this.attemptEditLogService.log(
        saved as AttemptSnapshot,
        now,
        userId,
        'DNS auto-assigned',
        tx,
      );
    }
    return missing;
  }

  /**
   * Waits for any other fill of the result: two at once would both read the
   * same last attempt and create its DNS twice
   */
  private async lockResultForFill(tx: Tx, resultId: string) {
    await tx.db
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assign-dns:${resultId}`}))`;
  }

  /**
   * Fills a result's remaining attempts with DNS. From double check
   * (`doubleCheck`), the same transaction saves the checked attempts and
   * marks the result double-checked, so it is sent once (SPEC-020).
   */
  async assignDnsOnRemainingAttempts(
    resultId: string,
    userId: string | null,
    options: AssignDnsDto = {},
  ) {
    const wcif = await this.storedWcif.getOrThrow();
    const roundId = await runInTransaction(this.prisma, async (tx) => {
      await this.lockResultForFill(tx, resultId);
      const result = await tx.db.result.findUnique({
        where: { id: resultId },
        include: { attempts: true },
      });
      if (!result) {
        throw new HttpException('Result not found', HttpStatus.NOT_FOUND);
      }
      const now = new Date();
      if (options.doubleCheck) {
        // An attempt entered since the scorecard was opened was never
        // compared with the paper: it can't be double-checked unseen
        const seen = new Set((options.attempts ?? []).map((a) => a.id));
        if (getCountingAttempts(result.attempts).some((a) => !seen.has(a.id))) {
          throw new HttpException(
            'New attempts came in since this scorecard was opened. Open it again.',
            HttpStatus.CONFLICT,
          );
        }
        for (const attempt of options.attempts ?? []) {
          const updated = await tx.db.attempt.update({
            where: { id: attempt.id, resultId },
            data: { penalty: attempt.penalty, value: attempt.value },
          });
          await this.attemptEditLogService.log(
            updated as AttemptSnapshot,
            now,
            userId,
            'Double checked',
            tx,
          );
        }
      }
      // Read again: the checked attempts may have changed what is missing
      const attempts = options.doubleCheck
        ? await tx.db.attempt.findMany({ where: { resultId } })
        : result.attempts;
      const refusal = this.dnsRefusal(
        attempts,
        result.roundId,
        wcif,
        !!options.doubleCheck,
      );
      if (refusal) {
        throw new HttpException(refusal, HttpStatus.BAD_REQUEST);
      }
      await this.fillRemainingWithDns(
        tx,
        resultId,
        attempts,
        result.roundId,
        wcif,
        userId,
        now,
      );
      if (options.doubleCheck) {
        await tx.db.result.update({
          where: { id: resultId },
          data: {
            isDoubleChecked: true,
            doubleCheckedAt: now,
            doubleCheckedBy: userId ? { connect: { id: userId } } : undefined,
          },
        });
      }
      await logChanges(tx.db, { result: [resultId] });
      return result.roundId;
    });
    // The DNS attempts change the result: live results need them too. A
    // double-checked result is sent whatever the frequency, as by Confirm
    if (options.doubleCheck) {
      try {
        await this.sendResult(resultId);
      } catch (e) {
        console.error(e);
      }
    } else {
      await this.sendScorecardUnlessNever(resultId);
    }
    this.appGateway.handleResultEntered(roundId);
    this.competitionService.requestGroupChangeCheck(roundId);
    return {
      message: 'DNS added',
      status: 200,
      error: false,
    };
  }

  /**
   * Fills the remaining attempts of several results of a round with DNS, all
   * or none: if any is refused, nothing is filled and the reply names who and
   * why. They are left to be double-checked (SPEC-020).
   */
  async assignDnsOnRemainingAttemptsInRound(
    roundId: string,
    resultIds: string[],
    userId: string,
  ) {
    const wcif = await this.storedWcif.getOrThrow();
    const ids = [...new Set(resultIds)];
    await runInTransaction(this.prisma, async (tx) => {
      // In a fixed order, so two bulk fills can't wait on each other
      for (const id of [...ids].sort()) {
        await this.lockResultForFill(tx, id);
      }
      const results = await tx.db.result.findMany({
        where: { id: { in: ids } },
        include: { attempts: true, person: publicPersonSelect },
      });
      const refusals = ids.flatMap((id) => {
        const result = results.find((r) => r.id === id);
        const refusal = !result
          ? 'Result not found'
          : result.roundId !== roundId
            ? 'Not in this round'
            : this.dnsRefusal(result.attempts, roundId, wcif, true);
        if (!refusal) return [];
        const who = result
          ? `${result.person.name} (${result.person.registrantId})`
          : id;
        return [`${who}: ${refusal}`];
      });
      if (refusals.length > 0) {
        throw new HttpException(
          `Nothing was filled. ${refusals.join('; ')}`,
          HttpStatus.BAD_REQUEST,
        );
      }
      const now = new Date();
      for (const result of results) {
        await this.fillRemainingWithDns(
          tx,
          result.id,
          result.attempts,
          roundId,
          wcif,
          userId,
          now,
        );
      }
      await logChanges(tx.db, { result: results.map((result) => result.id) });
    });
    // One by one after the transaction, like the quit list
    for (const id of ids) {
      await this.sendScorecardUnlessNever(id);
    }
    this.appGateway.handleResultEntered(roundId);
    this.competitionService.requestGroupChangeCheck(roundId);
    return {
      message: `DNS added for ${ids.length} ${ids.length === 1 ? 'competitor' : 'competitors'}`,
      filled: ids.length,
    };
  }

  /** Groups running in a room, or on a station pointed at one (SPEC-007) */
  private async getRunningGroupIds() {
    const [rooms, stations] = await Promise.all([
      this.prisma.room.findMany(),
      this.prisma.device.findMany({
        where: { customGroupId: { not: null }, retiredAt: null },
        select: { customGroupId: true },
      }),
    ]);
    return {
      running: new Set([
        ...rooms.flatMap((room) => room.currentGroupIds),
        ...stations.flatMap((s) => (s.customGroupId ? [s.customGroupId] : [])),
      ]),
      started: new Set(rooms.flatMap((room) => room.startedGroupIds)),
    };
  }

  async getResultsToDoubleCheckByRoundId(roundId: string) {
    const competition = await this.prisma.competition.findFirstOrThrow();
    const wcif = JSON.parse(JSON.stringify(competition.wcif));
    const roundInfo = getRoundInfoFromWcif(roundId, wcif);
    // A head-to-head competitor has as many attempts as their matches took,
    // and is done once they have no match left to play: until then their
    // result still grows, and a playing match's times are edited there
    const isH2h = isH2hRound(roundId, wcif);
    const maxAttempts = isH2h ? 0 : getNumberOfAttemptsForRound(roundId, wcif);
    const stillPlaying = isH2h
      ? await this.h2hMatchService.personsStillPlaying(this.prisma, roundId)
      : new Set<string>();

    const allResults = await this.prisma.result.findMany({
      where: {
        roundId: roundId,
        isDoubleChecked: false,
      },
      include: this.delegateResultsInclude,
    });
    const checkedResults = await this.prisma.result.findMany({
      where: { roundId, isDoubleChecked: true },
      select: { id: true, person: publicPersonSelect },
    });

    if (isH2h) {
      const results = allResults.filter(
        (result) =>
          !stillPlaying.has(result.personId) &&
          classifyResult(result.attempts, {
            maxAttempts: 0,
            isGroupRunning: false,
          }) === null &&
          getCountingAttempts(result.attempts).length > 0,
      );
      // Head-to-head rounds keep refusing DNS: nothing to list (SPEC-020)
      return {
        results,
        totalCount: results.length + checkedResults.length,
        doubleCheckedCount: checkedResults.length,
        notFinishedCount: allResults.length - results.length,
        checkedResults,
        unfinished: [],
      };
    }

    const { running } = await this.getRunningGroupIds();
    const groups = getCompetitorGroups(roundId, wcif);
    const cumulative = !!roundInfo?.timeLimit?.cumulativeRoundIds.length;
    const results: typeof allResults = [];
    const unfinished: (UnfinishedScorecard & (typeof allResults)[number])[] =
      [];
    for (const result of allResults) {
      const groupId = groups.get(result.person.registrantId ?? -1) ?? null;
      const reason = classifyResult(result.attempts, {
        maxAttempts,
        cutoff: roundInfo?.cutoff,
        isGroupRunning: isCompetitorGroupRunning(roundId, groupId, running),
      });
      if (reason === null) {
        // No counting attempt yet is no scorecard yet: a no-show
        if (getCountingAttempts(result.attempts).length > 0) {
          results.push(result);
        }
        continue;
      }
      unfinished.push({
        ...result,
        reason,
        groupId,
        missingAttemptNumbers: getMissingAttemptNumbers(
          result.attempts,
          maxAttempts,
          roundInfo?.cutoff,
        ),
        cumulativeLimit: cumulative
          ? await this.getRemainingAndUsedCumulativeLimit(result.id)
          : null,
      });
    }

    // Only finished results can be double-checked, so the rest stay out of
    // the total until they are done
    return {
      results,
      totalCount: results.length + checkedResults.length,
      doubleCheckedCount: checkedResults.length,
      notFinishedCount: unfinished.length,
      checkedResults,
      unfinished,
    };
  }

  /**
   * Rounds whose groups are all over that still have scorecards with
   * attempts missing, for Home's warning (SPEC-020)
   */
  async getRoundsWithUnfinishedScorecards() {
    const wcif = await this.storedWcif.get();
    if (!wcif) return [];
    const { running, started } = await this.getRunningGroupIds();
    const rounds = wcif.events
      .flatMap((event) => event.rounds)
      .filter(
        (round) =>
          !isH2hRound(round.id, wcif) &&
          isRoundOver(round.id, wcif, started, running),
      );
    if (rounds.length === 0) return [];
    const results = await this.prisma.result.findMany({
      where: {
        roundId: { in: rounds.map((round) => round.id) },
        isDoubleChecked: false,
      },
      select: { roundId: true, attempts: true },
    });
    return rounds.flatMap((round) => {
      const maxAttempts = getMaxAttempts(round.format);
      const count = results.filter(
        (result) =>
          result.roundId === round.id &&
          classifyResult(result.attempts, {
            maxAttempts,
            cutoff: round.cutoff,
            isGroupRunning: false,
          }) === 'missing',
      ).length;
      return count > 0 ? [{ roundId: round.id, count }] : [];
    });
  }

  async doubleCheckResult(data: DoubleCheckDto, userId: string) {
    // A time in a match still playing would change without re-deciding it
    for (const attempt of data.attempts) {
      const point = await this.h2hMatchService.pointOf(this.prisma, attempt.id);
      if (point && point.set.match.status !== 'FINISHED') {
        throw new HttpException(
          'This result has attempts in a match still playing. Double check it once the competitor has no match left.',
          HttpStatus.CONFLICT,
        );
      }
    }
    const result = await runInTransaction(this.prisma, async (tx) => {
      const checked = await tx.db.result.update({
        where: {
          id: data.resultId,
        },
        data: {
          isDoubleChecked: true,
          doubleCheckedAt: new Date(),
          doubleCheckedBy: {
            connect: {
              id: userId,
            },
          },
        },
      });
      const resultIds = new Set([checked.id]);
      const now = new Date();
      for (const attempt of data.attempts) {
        const updated = await tx.db.attempt.update({
          where: { id: attempt.id },
          data: { penalty: attempt.penalty, value: attempt.value },
        });
        resultIds.add(updated.resultId);
        await this.attemptEditLogService.log(
          updated as AttemptSnapshot,
          now,
          userId,
          'Double checked',
          tx,
        );
      }
      await logChanges(tx.db, { result: resultIds });
      return checked;
    });
    this.appGateway.handleResultEntered(result.roundId);
    await this.sendResult(result.id);
  }

  async undoDoubleCheckResultsByRoundId(roundId: string) {
    return runInTransaction(this.prisma, async ({ db }) => {
      const checked = await db.result.findMany({
        where: { roundId, isDoubleChecked: true, ...INCLUDING_REMOVED },
        select: { id: true },
      });
      const updated = await db.result.updateMany({
        where: {
          roundId: roundId,
        },
        data: {
          isDoubleChecked: false,
        },
      });
      await logChanges(db, { result: checked.map((result) => result.id) });
      return updated;
    });
  }

  async getPersonsWithNoResultsByRoundId(roundId: string) {
    const competition = await this.prisma.competition.findFirst();
    if (!competition) return [];
    const wcif = competition.wcif as unknown as Wcif;

    const existingResults = await this.prisma.result.findMany({
      where: { roundId },
      select: { person: { select: { registrantId: true } } },
    });
    const registrantIdsWithResults = new Set(
      existingResults.map((r) => r.person.registrantId).filter(Boolean),
    );

    const allPersons = await this.prisma.person.findMany({
      select: { id: true, registrantId: true, name: true, wcaId: true },
    });

    const eligibleRegistrantIds = new Set(
      getEligibleRegistrantIds(roundId, wcif),
    );

    return allPersons.filter(
      (p) =>
        p.registrantId &&
        eligibleRegistrantIds.has(p.registrantId) &&
        !registrantIdsWithResults.has(p.registrantId),
    );
  }

  async getResultsChecks(roundId?: string) {
    const whereParams = {};
    if (roundId) {
      whereParams['result'] = {
        roundId: roundId,
      };
    }
    const competition = await this.prisma.competition.findFirstOrThrow();
    const wcif = JSON.parse(JSON.stringify(competition.wcif));
    // Head-to-head rounds have no inspection penalties (I4c6)
    const exceededInspection = (
      await this.prisma.attempt.findMany({
        where: {
          inspectionTime: {
            gt: 15000,
          },
          status: AttemptStatus.STANDARD,
          ...whereParams,
        },
        include: this.attemptsInclude,
      })
    ).filter((attempt) => !isH2hRound(attempt.result.roundId, wcif));
    const dns = await this.prisma.attempt.findMany({
      where: {
        penalty: DNS_VALUE,
        status: AttemptStatus.STANDARD,
        ...whereParams,
      },
      include: this.attemptsInclude,
    });

    const penalties = await this.prisma.attempt.findMany({
      where: {
        penalty: {
          gt: 2,
        },
        ...whereParams,
      },
      include: this.attemptsInclude,
    });
    const attempts: ((typeof penalties)[number] & {
      fastAttemptRatio?: number;
      staffingWarnings?: StaffingWarning[];
    })[] = [];
    for (const attempt of exceededInspection) {
      const alreadyChecked = attempts.some((a) => a.id === attempt.id);
      if (!alreadyChecked) {
        attempts.push(attempt);
      }
    }
    for (const attempt of penalties) {
      const alreadyChecked = attempts.some((a) => a.id === attempt.id);
      if (!alreadyChecked) {
        attempts.push(attempt);
      }
    }
    for (const attempt of dns) {
      const alreadyChecked = attempts.some((a) => a.id === attempt.id);
      const cumulative = isCumulativeLimit(attempt.result.roundId, wcif);
      if (!alreadyChecked && !cumulative) {
        attempts.push(attempt);
      }
    }

    // Fast attempt detection: flag attempts < 50% of mean of other valid attempts in same result
    const FAST_THRESHOLD = 0.5;
    const allValidAttempts = await this.prisma.attempt.findMany({
      where: {
        type: AttemptType.STANDARD_ATTEMPT,
        status: AttemptStatus.STANDARD,
        replacedBy: null,
        penalty: { notIn: [DNF_VALUE, DNS_VALUE] },
        value: { gt: 0 },
        ...whereParams,
      },
      include: this.attemptsInclude,
    });

    const byResult = new Map<
      string,
      { attempt: (typeof allValidAttempts)[0]; effectiveTime: number }[]
    >();
    for (const attempt of allValidAttempts) {
      const t = attemptTimeWithPenalty(attempt);
      const forResult = byResult.get(attempt.resultId) ?? [];
      forResult.push({ attempt, effectiveTime: t });
      byResult.set(attempt.resultId, forResult);
    }

    for (const resultAttempts of byResult.values()) {
      if (resultAttempts.length < 3) continue;
      for (const { attempt, effectiveTime } of resultAttempts) {
        const others = resultAttempts.filter(
          (ra) => ra.attempt.id !== attempt.id,
        );
        const meanOthers =
          others.reduce((sum, ra) => sum + ra.effectiveTime, 0) / others.length;
        if (effectiveTime < FAST_THRESHOLD * meanOthers) {
          const alreadyChecked = attempts.some((a) => a.id === attempt.id);
          if (!alreadyChecked) {
            (attempt as any).fastAttemptRatio = effectiveTime / meanOthers;
            attempts.push(attempt);
          }
        }
      }
    }

    const staffingChecks = await this.getStaffingChecks(roundId);
    for (const check of staffingChecks) {
      const existing = attempts.find((attempt) => attempt.id === check.id);
      if (existing) {
        existing.staffingWarnings = check.staffingWarnings;
      } else {
        attempts.push(check);
      }
    }

    return attempts;
  }

  private async getStaffingChecks(roundId?: string) {
    const [attempts, attendance] = await Promise.all([
      this.prisma.attempt.findMany({
        where: roundId ? { result: { roundId } } : {},
        include: this.attemptsInclude,
      }),
      this.prisma.staffActivity.findMany({
        where: {
          role: StaffRole.COMPETITOR,
          status: StaffActivityStatus.PRESENT,
          ...(roundId ? { groupId: { startsWith: `${roundId}-g` } } : {}),
        },
        select: { personId: true, groupId: true, role: true, status: true },
      }),
    ]);
    const warnings = getStaffingWarnings(attempts, attendance);
    return attempts
      .filter((attempt) => warnings.has(attempt.id))
      .map((attempt) => ({
        ...attempt,
        staffingWarnings: warnings.get(attempt.id),
      }));
  }

  async getSubmittedAttempts(roundId: string, personId: string, tx?: Tx) {
    const attempts = await (tx?.db ?? this.prisma).attempt.findMany({
      where: {
        result: {
          personId,
          roundId,
        },
        status: {
          not: AttemptStatus.SCRAMBLED,
        },
      },
    });
    // An attempt that went through an incident counts once it's resolved
    const isDone = (attempt: Attempt) =>
      attempt.status === AttemptStatus.STANDARD ||
      attempt.status === AttemptStatus.RESOLVED;
    const submittedAttempts: Attempt[] = [];
    attempts.forEach((attempt) => {
      if (
        attempt.replacedBy === null &&
        attempt.type === AttemptType.STANDARD_ATTEMPT &&
        !submittedAttempts.some((a) => a.id === attempt.id) &&
        isDone(attempt)
      ) {
        submittedAttempts.push(attempt);
      } else if (
        attempt.replacedBy !== null &&
        attempt.status === AttemptStatus.EXTRA_GIVEN
      ) {
        const extraAttempt = this.wcaService.getExtra(attempt.id, attempts);
        if (
          extraAttempt &&
          !submittedAttempts.some((a) => a.id === extraAttempt.id) &&
          isDone(extraAttempt)
        ) {
          submittedAttempts.push(extraAttempt);
        }
      }
    });
    return submittedAttempts;
  }

  async checkCumulativeLimit(
    personId: string,
    limit: TimeLimit,
    submittedAttempts: any[],
    tx?: Tx,
  ) {
    if (limit.cumulativeRoundIds.length === 0) return true;
    if (limit.cumulativeRoundIds.length === 1) {
      const sum = submittedAttempts.reduce(
        (total, attempt) => total + attemptTimeWithPenalty(attempt),
        0,
      );
      return sum < limit.centiseconds;
    }
    if (limit.cumulativeRoundIds.length > 1) {
      return await this.checkCumulativeLimitForMultipleRounds(
        personId,
        limit.cumulativeRoundIds,
        limit.centiseconds,
        tx,
      );
    }
  }

  async getCumulativeSumForMultipleRounds(
    personId: string,
    roundsIds: string[],
    tx?: Tx,
  ) {
    let used = 0;
    for (const roundId of roundsIds) {
      const submittedAttempts = await this.getSubmittedAttempts(
        roundId,
        personId,
        tx,
      );
      submittedAttempts.forEach((attempt) => {
        used += attemptTimeWithPenalty(attempt);
      });
    }
    return used;
  }

  async checkCumulativeLimitForMultipleRounds(
    personId: string,
    roundsIds: string[],
    limit: number,
    tx?: Tx,
  ) {
    const used = await this.getCumulativeSumForMultipleRounds(
      personId,
      roundsIds,
      tx,
    );
    return used < limit;
  }

  async getRemainingAndUsedCumulativeLimit(resultId: string) {
    const result = await this.prisma.result.findUnique({
      where: {
        id: resultId,
      },
    });
    if (!result) {
      throw new Error('Result not found');
    }
    const wcif = await this.storedWcif.getOrThrow();
    // A round with no time limit (multi-blind's is null) or no cumulative one
    const timeLimit = getRoundInfoFromWcif(result.roundId, wcif)?.timeLimit;
    if (!timeLimit?.cumulativeRoundIds.length) {
      return {
        remaining: null,
        used: null,
      };
    }
    const { personId, roundId } = result;
    const roundsIds =
      timeLimit.cumulativeRoundIds.length > 1
        ? timeLimit.cumulativeRoundIds
        : [roundId];
    const used = await this.getCumulativeSumForMultipleRounds(
      personId,
      roundsIds,
    );
    const limit = timeLimit.centiseconds;
    return {
      used,
      remaining: Math.max(0, limit - used),
    };
  }

  /**
   * Closes attempts a missed cutoff made unnecessary. Returns how many. In a
   * caller's transaction, the caller logs the result.
   */
  async settleWaitingExtras(resultId: string, tx?: Tx): Promise<number> {
    if (!tx) {
      return runInTransaction(this.prisma, async (own) => {
        const voided = await this.settleWaitingExtras(resultId, own);
        if (voided > 0) await logChanges(own.db, { result: [resultId] });
        return voided;
      });
    }
    const db = tx.db;
    const wcif = await this.storedWcif.get(db);
    const result = await db.result.findUnique({
      where: { id: resultId },
      include: { attempts: true },
    });
    if (!wcif || !result) return 0;
    const roundInfo = getRoundInfoFromWcif(result.roundId, wcif);
    const attemptsToVoid = getAttemptsToVoid(
      result.attempts,
      roundInfo?.cutoff,
    );
    const now = new Date();
    for (const attempt of attemptsToVoid) {
      const voided = await db.attempt.update({
        where: { id: attempt.id },
        data: { status: AttemptStatus.VOIDED },
      });
      await this.attemptEditLogService.log(
        voided as AttemptSnapshot,
        now,
        null,
        'No longer needed: cutoff not met',
        tx,
      );
    }
    return attemptsToVoid.length;
  }

  async getNextAttemptData(cardId: string, roundId: string) {
    const competitor = await this.personService.getPersonByCardId(cardId);
    if (!competitor) {
      throw new HttpException('Competitor not found', 404);
    }
    // Only reads: a station asks this for whoever scans, judges included, so
    // creating the result here left an empty one in the round for each judge
    const result = await this.prisma.result.findUnique({
      where: { personId_roundId: { personId: competitor.id, roundId } },
      select: { id: true, removedAt: true },
    });
    if (result?.removedAt) {
      throw new HttpException(
        'Removed from this round (Regulation 9t)',
        HttpStatus.CONFLICT,
      );
    }
    const attempts = result
      ? await this.prisma.attempt.findMany({
          where: {
            resultId: result.id,
          },
          include: { extraGrant: { select: { useFreshSet: true } } },
        })
      : [];
    const sortedAttempts = getSortedStandardAttempts(attempts);
    const sortedExtraAttempts = getSortedExtraAttempts(attempts);
    if (sortedAttempts.length === 0 && sortedExtraAttempts.length === 0) {
      return {
        scrambleData: {
          num: 1,
          isExtra: false,
        },
        person: competitor,
      };
    }
    const [waitingAttempt] = getAttemptsWaitingForExtra(attempts);
    if (waitingAttempt) {
      // A redo on a fresh set is stored as extras, but the competitor sees the
      // attempt it replaces and gets that set's normal scramble for it
      const scramble = waitingAttempt.extraGrant?.useFreshSet
        ? {
            num: getAttemptPosition(waitingAttempt, attempts),
            isExtra: false,
          }
        : undefined;
      const lastExtraAttempt =
        sortedExtraAttempts[sortedExtraAttempts.length - 1];
      if (
        lastExtraAttempt &&
        lastExtraAttempt.status === AttemptStatus.SCRAMBLED
      ) {
        return {
          scrambleData: {
            num: lastExtraAttempt.attemptNumber,
            isExtra: true,
            scramble,
          },
          person: competitor,
        };
      }
      return {
        scrambleData: {
          num: getNextExtraNumber(attempts),
          isExtra: true,
          scramble,
        },
        person: competitor,
      };
    }
    const wcif = await this.storedWcif.getOrThrow();
    const currentRoundId = roundId.split('-g')[0];
    const roundInfo = getRoundInfoFromWcif(currentRoundId, wcif);
    if (!roundInfo) {
      throw new HttpException('Round not found', 404);
    }

    let attemptNumber = 1;
    const maxAttempts = getMaxAttempts(roundInfo.format);
    const lastAttempt = sortedAttempts[sortedAttempts.length - 1];
    if (lastAttempt && lastAttempt.status === AttemptStatus.SCRAMBLED) {
      return {
        scrambleData: {
          num: lastAttempt.attemptNumber,
          isExtra: false,
        },
        person: competitor,
      };
    }
    // A head-to-head round has no last attempt: the bracket says who plays
    if (
      lastAttempt &&
      lastAttempt.attemptNumber >= maxAttempts &&
      !isH2hRound(currentRoundId, wcif)
    ) {
      //No attempts left
      return {
        scrambleData: {
          num: -1,
          isExtra: false,
        },
        person: competitor,
      };
    }
    if (lastAttempt) {
      attemptNumber = lastAttempt.attemptNumber + 1;
    }
    return {
      scrambleData: {
        num: attemptNumber,
        isExtra: false,
      },
      person: competitor,
    };
  }
}
