import {
  forwardRef,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
} from '@nestjs/common';
import { AppGateway } from 'src/app.gateway';
import { assertNumberInFormat } from 'src/attempt/attemptNumber';
import {
  AttemptEditLogService,
  AttemptSnapshot,
} from 'src/attempt-edit-log/attempt-edit-log.service';
import { AttendanceService } from 'src/attendance/attendance.service';
import { Changes, logChanges } from 'src/change-log/changeLog';
import { CompetitionService } from 'src/competition/competition.service';
import { DNS_VALUE } from 'src/constants';
import { DbService, runInTransaction, Tx } from 'src/db/db.service';
import { StoredWcifService } from 'src/db/storedWcif.service';
import { DeviceService } from 'src/device/device.service';
import {
  getStationGroupIds,
  getStationRoundIds,
  groupIdToRoundId,
} from 'src/device/stationRounds';
import { isUnofficialEvent } from 'src/events';
import { H2hMatchService, H2hRefusal } from 'src/h2h/h2hMatch.service';
import { isH2hRound } from 'src/h2h/h2hRound';
import { h2hStationText } from 'src/h2h/stationText';
import { PersonService } from 'src/person/person.service';
import { CreateScrambledAttemptDto } from 'src/scrambling/dto/createScrambledAttempt.dto';
import { getTranslation } from 'src/translations/translations';
import { getMaxAttempts } from 'src/wcif-helpers';
import { getPersonFromWcif, getRoundInfoFromWcif } from 'wcif-helpers';

import {
  AttemptStatus,
  AttemptType,
  Device,
  DeviceType,
  Person,
  Prisma,
  Result,
  SendingResultsFrequency,
  StaffRole,
} from '../generated/prisma/client';
import { EnterAttemptDto } from './dto/enterAttempt.dto';
import {
  checkAttemptLimit,
  checkCutoff,
  getAttemptsWaitingForExtra,
  getCountingAttempts,
  getNextExtraNumber,
  getReaderLocale,
  getRoundResultText,
  getSortedStandardAttempts,
  isCompetitorSignedInForEvent,
  isSameAttemptResent,
} from './helpers';
import { ResultService } from './result.service';
import { TutorialFromDeviceService } from './tutorialFromDevice.service';

/**
 * Waiting for a free connection, and for the whole entry. The connector gives
 * up on a reply after 7.5 s, and the station then resends the solve
 */
const ENTER_ATTEMPT_TRANSACTION = { maxWait: 5_000, timeout: 7_500 };

/** A station reply, as `enterAttempt` returns it */
interface StationReply {
  message: string;
  shouldResetTime?: boolean;
  status: number;
  error: boolean;
  errorDetails?: { key: string; competitorName?: string | null };
}

/**
 * Refuses a solve from inside the transaction, so nothing it wrote so far
 * is saved: `enterAttempt` answers the station with the reply after the
 * rollback
 */
class RefusedSolve extends Error {
  constructor(readonly reply: StationReply) {
    super(reply.message);
  }
}

/** What a station's solve wrote, for the change log */
interface StationWrites {
  results: Set<string>;
  /** Staff activities marked present, by their unique key */
  present: Prisma.StaffActivityPersonIdGroupIdRoleCompoundUniqueInput[];
}

export class ResultFromDeviceService {
  constructor(
    private readonly prisma: DbService,
    private readonly appGateway: AppGateway,
    private readonly attendanceService: AttendanceService,
    @Inject(forwardRef(() => DeviceService))
    private readonly deviceService: DeviceService,
    private readonly personService: PersonService,
    @Inject(forwardRef(() => ResultService))
    private readonly resultService: ResultService,
    private readonly attemptEditLogService: AttemptEditLogService,
    @Inject(forwardRef(() => CompetitionService))
    private readonly competitionService: CompetitionService,
    private readonly tutorialFromDevice: TutorialFromDeviceService,
    private readonly storedWcif: StoredWcifService,
    private readonly h2hMatchService: H2hMatchService,
  ) {}

  private logger = new Logger('ResultFromDeviceService');

  async getStationByEspId(espId: number, tx?: Tx) {
    return await this.deviceService.getDeviceByEspId(
      espId,
      DeviceType.STATION,
      tx,
    );
  }

  /**
   * Everything an attempt writes is one transaction: one commit, so one wait
   * for the disk instead of one per write, and no half-entered attempt if a
   * write fails. A slow disk on the router made each commit cost up to
   * seconds during a competition.
   */
  async enterAttempt(data: EnterAttemptDto) {
    // Nothing from a tutorial solve is saved (SPEC-012)
    if (await this.tutorialFromDevice.isTutorialAttempt(data)) {
      return this.tutorialFromDevice.enterAttempt(data);
    }
    try {
      return await runInTransaction(
        this.prisma,
        async (tx) => {
          const writes: StationWrites = { results: new Set(), present: [] };
          const reply = await this.enterAttemptInTransaction(data, tx, writes);
          await logChanges(tx.db, await this.stationChanges(tx, writes));
          return reply;
        },
        ENTER_ATTEMPT_TRANSACTION,
      );
    } catch (e) {
      if (e instanceof RefusedSolve) return e.reply;
      throw e;
    }
  }

  private async stationChanges(
    tx: Tx,
    writes: StationWrites,
  ): Promise<Changes> {
    const activities =
      writes.present.length === 0
        ? []
        : await tx.db.staffActivity.findMany({
            where: { OR: writes.present },
            select: { id: true },
          });
    return {
      result: writes.results,
      staffActivity: activities.map((activity) => activity.id),
    };
  }

  private async enterAttemptInTransaction(
    data: EnterAttemptDto,
    tx: Tx,
    writes: StationWrites,
  ) {
    // A station resends a solve whose reply it lost. The first send's attempt
    // isn't visible until it commits, so the resend waits for it here and is
    // then answered as already entered, instead of entering it twice
    await tx.db
      .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`enter-attempt:${data.espId}:${data.sessionId}`}))`;
    // The WCIF comes parsed from StoredWcifService, not with the row
    const competition = await tx.db.competition.findFirst({
      omit: { wcif: true },
    });
    if (!competition) {
      return {
        message: getTranslation('competitionNotFound', 'en'),
        shouldResetTime: true,
        status: 404,
        error: true,
        errorDetails: { key: 'competitionNotFound' },
      };
    }
    // Translations fall back to English for a missing locale, too
    const defaultLocale = competition.defaultLocale ?? 'en';

    const device = await this.getStationByEspId(data.espId, tx);
    if (!device) {
      return {
        message: getTranslation('stationNotFound', defaultLocale),
        shouldResetTime: false,
        status: 404,
        error: true,
        errorDetails: { key: 'stationNotFound' },
      };
    }
    const stationGroupIds = getStationGroupIds(device);
    const stationRoundIds = getStationRoundIds(device);
    if (stationRoundIds.length === 0) {
      return {
        message: getTranslation('noGroups', defaultLocale),
        status: 400,
        shouldResetTime: false,
        error: true,
        errorDetails: { key: 'noGroups' },
      };
    }
    // The station sends the group it was given at the card scan. A solve from
    // a round the station no longer takes (its room or a delegate changed it
    // mid-solve) must not land in the new round (SPEC-007)
    let roundId: string;
    if (data.groupId) {
      roundId = groupIdToRoundId(data.groupId);
      // A solve resent after a lost reply is answered as already entered below
      const isResent = !!(await tx.db.attempt.findFirst({
        where: { sessionId: data.sessionId, deviceId: device.id },
        select: { id: true },
      }));
      if (!stationRoundIds.includes(roundId) && !isResent) {
        // In the language the judge and competitor read, like every other reply
        const [competitor, judge] = await Promise.all([
          this.personService.getPersonByCardId(
            data.competitorId.toString(),
            tx,
          ),
          data.judgeId
            ? this.personService.getPersonByCardId(data.judgeId.toString(), tx)
            : null,
        ]);
        return {
          message: getTranslation(
            'stationRoundChanged',
            getReaderLocale(competitor, judge, defaultLocale),
          ),
          shouldResetTime: false,
          status: 409,
          error: true,
          errorDetails: {
            key: 'stationRoundChanged',
            competitorName: competitor?.name ?? null,
          },
        };
      }
    } else if (stationRoundIds.length === 1) {
      roundId = stationRoundIds[0];
    } else {
      return {
        message: getTranslation('groupNotFound', defaultLocale),
        shouldResetTime: false,
        status: 400,
        error: true,
        errorDetails: { key: 'groupNotFound' },
      };
    }

    const competitor = await this.personService.getPersonByCardId(
      data.competitorId.toString(),
      tx,
    );
    // The competition language until a judge card tells us who is reading
    let locale = defaultLocale;
    if (!competitor) {
      return {
        message: getTranslation('competitorNotFound', locale),
        shouldResetTime: true,
        status: 404,
        error: true,
        errorDetails: { key: 'competitorNotFound', cardId: data.competitorId },
      };
    }
    const wcif = await this.storedWcif.get(tx.db);
    if (!wcif) {
      return {
        message: getTranslation('competitionNotFound', locale),
        shouldResetTime: true,
        status: 404,
        error: true,
        errorDetails: { key: 'competitionNotFound' },
      };
    }
    const groupId =
      stationGroupIds.find((g) => g === data.groupId) ??
      stationGroupIds.find((g) => groupIdToRoundId(g) === roundId);
    if (groupId) {
      await this.attendanceService.markCompetitorAsPresent(
        competitor.id,
        groupId,
        device.id,
        tx,
      );
      writes.present.push({
        personId: competitor.id,
        groupId,
        role: StaffRole.COMPETITOR,
      });
    }

    const previousAttemptWithSameSessionId = await tx.db.attempt.findFirst({
      where: {
        sessionId: data.sessionId,
        deviceId: device.id,
      },
      include: { result: { select: { personId: true } } },
    });
    if (previousAttemptWithSameSessionId) {
      if (previousAttemptWithSameSessionId.status === AttemptStatus.RESOLVED) {
        if (data.judgeId) {
          writes.results.add(previousAttemptWithSameSessionId.resultId);
          return this.updateResolvedIncident(
            previousAttemptWithSameSessionId.id,
            data.judgeId.toString(),
            locale,
            tx,
          );
        } else {
          return {
            message: getTranslation('judgeCardNotScanned', locale),
            shouldResetTime: false,
            status: 400,
            error: true,
            errorDetails: {
              key: 'judgeCardNotScanned',
              competitorName: competitor.name,
            },
          };
        }
      }
      // The reply to the first send was lost: the station may drop its copy,
      // but only if it is the attempt we have, unchanged
      const judge = data.judgeId
        ? await this.personService.getPersonByCardId(
            data.judgeId.toString(),
            tx,
          )
        : null;
      const sameAttempt = isSameAttemptResent(
        previousAttemptWithSameSessionId,
        {
          value: data.value,
          valueMs: data.valueMs,
          inspectionTime: data.inspectionTime,
          penalty: data.penalty,
          competitorId: competitor.id,
          judgeId: judge?.id ?? null,
        },
      );
      return {
        message: getTranslation('attemptAlreadyEntered', locale),
        shouldResetTime: sameAttempt,
        status: 409,
        error: true,
        errorDetails: {
          key: 'attemptAlreadyEntered',
          competitorName: competitor.name,
        },
      };
    }

    // judgeId is optional: a delegate call can come without a judge card
    const judge = data.judgeId
      ? await this.personService.getPersonByCardId(data.judgeId.toString(), tx)
      : null;

    if (!judge && !data.isDelegate) {
      return {
        message: getTranslation('judgeNotFound', locale),
        shouldResetTime: false,
        status: 404,
        error: true,
        errorDetails: { key: 'judgeNotFound', cardId: data.judgeId ?? null },
      };
    }
    if (judge && judge.id === competitor.id) {
      return {
        message: getTranslation('judgeIsCompetitor', locale),
        shouldResetTime: false,
        status: 400,
        error: true,
        errorDetails: {
          key: 'judgeIsCompetitor',
          competitorName: competitor.name,
        },
      };
    }

    if (judge) {
      if (groupId) {
        await this.attendanceService.markJudgeAsPresent(
          judge.id,
          groupId,
          device.id,
          tx,
        );
        writes.present.push({
          personId: judge.id,
          groupId,
          role: StaffRole.JUDGE,
        });
      }
      locale = getReaderLocale(competitor, judge, defaultLocale);
    }

    const currentRoundId = roundId;
    const roundInfo = getRoundInfoFromWcif(currentRoundId, wcif);
    // The station's round was taken out of the WCIF since it was assigned
    if (!roundInfo) {
      return {
        message: getTranslation('groupNotFound', locale),
        shouldResetTime: false,
        status: 400,
        error: true,
        errorDetails: { key: 'groupNotFound' },
      };
    }
    // Someone added on site has no registrant id, so no WCIF entry either
    const competitorWcifInfo =
      competitor.registrantId === null
        ? undefined
        : getPersonFromWcif(competitor.registrantId, wcif);
    const competitorSignedInForEvent = isCompetitorSignedInForEvent(
      competitorWcifInfo,
      currentRoundId.split('-')[0],
    );
    if (
      !competitorSignedInForEvent &&
      !isUnofficialEvent(currentRoundId.split('-')[0])
    ) {
      return {
        message: getTranslation('competitorIsNotSignedInForEvent', locale),
        shouldResetTime: false,
        status: 400,
        error: true,
        errorDetails: {
          key: 'competitorIsNotSignedInForEvent',
          competitorName: competitor.name,
        },
      };
    }
    const result = await this.resultService.getResultOrCreateIncludingRemoved(
      competitor.id,
      currentRoundId,
      tx,
    );
    if (result.removedAt) {
      return {
        message: getTranslation('competitorRemovedFromRound', locale),
        shouldResetTime: false,
        status: 409,
        error: true,
        errorDetails: {
          key: 'competitorRemovedFromRound',
          competitorName: competitor.name,
        },
      };
    }
    // Possibly just created, and kept even if no attempt is entered below
    if (result.attempts.length === 0) writes.results.add(result.id);

    // A head-to-head round has no attempt count: the solve races a point
    // of the competitor's playing match (SPEC-001)
    if (isH2hRound(currentRoundId, wcif)) {
      writes.results.add(result.id);
      return this.enterH2hAttempt(data, tx, {
        device,
        competitor,
        judge,
        result,
        timeLimit: roundInfo.timeLimit?.centiseconds ?? 0,
        locale,
      });
    }

    const attempts = await tx.db.attempt.findMany({
      where: {
        resultId: result.id,
        status: {
          not: AttemptStatus.SCRAMBLED,
        },
      },
    });

    const finalData = await this.getValidatedData(
      competitor.id,
      roundInfo,
      data,
      tx,
    );

    if (!finalData.cutoffPassed) {
      return {
        message: getTranslation('cutoffNotPassed', locale),
        shouldResetTime: true,
        status: 400,
        error: true,
        errorDetails: {
          key: 'cutoffNotPassed',
          competitorName: competitor.name,
        },
      };
    }
    const sortedAttempts = getSortedStandardAttempts(attempts);

    let extraEntered = false;
    let enteredAttemptNumber = 1;
    const [attemptToReplace] = getAttemptsWaitingForExtra(attempts);
    if (attemptToReplace) {
      writes.results.add(result.id);
      enteredAttemptNumber = getNextExtraNumber(attempts);
      const extraAttempt =
        await this.createAnExtraAttemptAnReplaceTheOriginalOne(
          {
            ...finalData,
            device,
            judge,
            competitor,
            result,
            attemptNumber: enteredAttemptNumber,
          },
          attemptToReplace.id,
          tx,
        );
      extraEntered = true;
      if (data.isDelegate) {
        return this.notifyDelegate(
          device.name,
          competitor.name,
          locale,
          extraAttempt.id,
          tx,
        );
      }
      const voided = await this.resultService.settleWaitingExtras(
        result.id,
        tx,
      );
      if (finalData.dnsOther && voided === 0) {
        await this.dnsRemainingAttempts(
          result.id,
          getMaxAttempts(roundInfo.format),
          tx,
        );
      }
    }
    if (!extraEntered) {
      let attemptNumber = 1;
      const maxAttempts = getMaxAttempts(roundInfo.format);
      const lastAttempt = sortedAttempts[sortedAttempts.length - 1];
      if (lastAttempt && lastAttempt.attemptNumber >= maxAttempts) {
        return {
          message: getTranslation('noAttemptsLeft', locale),
          shouldResetTime: false,
          status: 400,
          error: true,
          errorDetails: {
            key: 'noAttemptsLeft',
            competitorName: competitor.name,
          },
        };
      }
      if (lastAttempt) {
        attemptNumber = lastAttempt.attemptNumber + 1;
      }
      enteredAttemptNumber = attemptNumber;
      writes.results.add(result.id);
      const attempt = await this.createOrUpdateScrambledAttempt(
        data,
        AttemptType.STANDARD_ATTEMPT,
        attemptNumber,
        finalData,
        device,
        result,
        judge as Person,
        tx,
      );
      if (data.isDelegate) {
        return this.notifyDelegate(
          device.name,
          competitor.name,
          locale,
          attempt.id,
          tx,
        );
      }
      if (finalData.dnsOther) {
        await this.dnsOtherAttempts(attemptNumber, maxAttempts, result.id, tx);
      }
    }
    if (
      competition.sendingResultsFrequency ===
      SendingResultsFrequency.AFTER_SOLVE
    ) {
      tx.afterCommit(() => this.enterResultToExternalService(result.id));
    }
    tx.afterCommit(() => {
      this.appGateway.handleResultEntered(result.roundId, {
        resultId: result.id,
        attemptNumber: attemptToReplace?.attemptNumber ?? enteredAttemptNumber,
      });
      this.competitionService.requestGroupChangeCheck(result.roundId);
      this.resultService.forgetLiveRoundAttempts(
        result.personId,
        result.roundId,
      );
      this.appGateway.recordLastSolve(data.espId, {
        personName: competitor.name,
        value: finalData.value,
        penalty: finalData.penalty,
        attemptNumber: enteredAttemptNumber,
        isExtra: extraEntered,
      });
    });
    const enteredMessage = finalData.limitPassed
      ? getTranslation('attemptEntered', locale)
      : getTranslation('attemptEnteredButReplacedToDnf', locale);
    const roundResultText = await this.getFinishedRoundResultText(
      result.id,
      roundInfo,
      tx,
    );
    return {
      // The station shows the first two words on the top line and the rest
      // below, so the two-word result goes first to get a line of its own
      message: roundResultText
        ? `${roundResultText} ${enteredMessage}`
        : enteredMessage,
      shouldResetTime: true,
      status: 200,
      error: false,
    };
  }

  /**
   * A solve in a head-to-head round goes into the competitor's playing
   * match through the point engine, in this transaction and under its
   * locks: the first empty slot of the current set, or a new point. The
   * reply says where the match stands. A solve with nowhere to go is
   * refused and nothing is saved. The station keeps the time only of a
   * solve a point ahead, to send again once the opponent catches up.
   */
  private async enterH2hAttempt(
    data: EnterAttemptDto,
    tx: Tx,
    context: {
      device: Device;
      competitor: Pick<Person, 'id' | 'name'>;
      judge: Pick<Person, 'id'> | null;
      result: Result;
      /** Per attempt, in centiseconds; 0 for none */
      timeLimit: number;
      locale: string;
    },
  ): Promise<StationReply> {
    const { device, competitor, judge, result, timeLimit, locale } = context;
    // Format h has no cutoff, and a bracket can't be made for a round with
    // a cumulative limit: only the per-attempt limit applies (A1a)
    const limitPassed =
      timeLimit <= 0 || checkAttemptLimit(data.value, timeLimit);
    const finalData = { ...data, penalty: limitPassed ? data.penalty : -1 };
    let recorded;
    try {
      recorded = await this.h2hMatchService.recordAttempt(tx, {
        roundId: result.roundId,
        personId: competitor.id,
        resultId: result.id,
        fromStation: {
          value: finalData.value,
          penalty: finalData.penalty,
          solvedAt: new Date(data.solvedAt),
        },
        create: (attemptNumber, type) =>
          this.createOrUpdateScrambledAttempt(
            data,
            type,
            attemptNumber,
            finalData,
            device,
            result,
            judge ?? undefined,
            tx,
          ),
      });
    } catch (e) {
      if (!(e instanceof H2hRefusal)) throw e;
      throw new RefusedSolve({
        message: getTranslation(e.key, locale),
        // Only a solve a point ahead may be sent again as it is: it was
        // raced on the next point, which waits for the opponent. Any other
        // refused solve was raced on no point the match can give it now
        shouldResetTime: e.key !== 'h2hWaitingForOpponent',
        status: 409,
        error: true,
        errorDetails: { key: e.key, competitorName: competitor.name },
      });
    }
    const { attempt, replaced } = recorded;
    if (replaced) {
      await this.attemptEditLogService.log(
        replaced,
        new Date(),
        null,
        `Replaced by extra ${attempt.attemptNumber}`,
        tx,
      );
    }
    if (data.isDelegate) {
      return this.notifyDelegate(
        device.name,
        competitor.name,
        locale,
        attempt.id,
        tx,
      );
    }
    tx.afterCommit(() => {
      this.appGateway.handleResultEntered(result.roundId, {
        resultId: result.id,
        attemptNumber: attempt.attemptNumber,
      });
      this.competitionService.requestGroupChangeCheck(result.roundId);
      this.resultService.forgetLiveRoundAttempts(
        result.personId,
        result.roundId,
      );
      this.appGateway.recordLastSolve(data.espId, {
        personName: competitor.name,
        value: attempt.value,
        penalty: attempt.penalty,
        attemptNumber: attempt.attemptNumber,
        isExtra: attempt.type === AttemptType.EXTRA_ATTEMPT,
      });
    });
    const outcome = await this.h2hMatchService.stationOutcome(
      tx.db,
      recorded.matchId,
      recorded.pointId,
      recorded.side,
    );
    return {
      message: h2hStationText(
        outcome,
        (key) => getTranslation(key, locale),
        getTranslation('h2hScore', locale),
      ),
      shouldResetTime: true,
      status: 200,
      error: false,
    };
  }

  async createScrambledAttempt(data: CreateScrambledAttemptDto) {
    const { personId, roundId, attemptNumber } = data;
    const type = data.isExtra
      ? AttemptType.EXTRA_ATTEMPT
      : AttemptType.STANDARD_ATTEMPT;
    if (!data.isExtra) {
      // An attempt already saved past the format can still be signed again
      const saved = await this.prisma.attempt.count({
        where: { attemptNumber, type, result: { personId, roundId } },
      });
      if (saved === 0) {
        const wcif = await this.storedWcif.getOrThrow();
        assertNumberInFormat({ attemptNumber, type }, roundId, wcif);
      }
    }

    const result = await this.resultService.getResultOrCreate(
      personId,
      roundId,
    );

    return runInTransaction(this.prisma, async (tx) => {
      // The device offers the same scramble until it is solved, so it can be
      // signed again, even from two devices at once. Each sign waits for the
      // previous one and updates its attempt: the last sign is who handed the
      // cube over, and when
      await tx.db
        .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`scramble:${result.id}:${type}:${data.attemptNumber}`}))`;
      const existing = await tx.db.attempt.findMany({
        where: {
          resultId: result.id,
          attemptNumber: data.attemptNumber,
          type,
        },
      });
      // A device still showing a scramble whose solve the station has since
      // entered. Numbers are never reused, so a new scrambled attempt would
      // sit next to the solved one for good
      // The key tells this refusal apart from other conflicts on this
      // endpoint, such as a competitor removed from the round
      const alreadyEntered = () =>
        new HttpException(
          {
            statusCode: HttpStatus.CONFLICT,
            key: 'attemptAlreadyEntered',
            message: `${data.isExtra ? 'Extra' : 'Attempt'} ${data.attemptNumber} was already entered`,
          },
          HttpStatus.CONFLICT,
        );
      if (existing.some((a) => a.status !== AttemptStatus.SCRAMBLED)) {
        throw alreadyEntered();
      }
      const signed = {
        scramblerId: data.scramblerId,
        scrambledAt: new Date(),
      };
      const scrambled = existing[0];
      if (scrambled) {
        // The station may enter the solve while this sign waits for the row,
        // so update it only while it is still scrambled
        const { count } = await tx.db.attempt.updateMany({
          where: { id: scrambled.id, status: AttemptStatus.SCRAMBLED },
          data: signed,
        });
        if (count === 0) {
          throw alreadyEntered();
        }
      }
      const attempt = scrambled
        ? await tx.db.attempt.findUniqueOrThrow({ where: { id: scrambled.id } })
        : await tx.db.attempt.create({
            data: {
              ...signed,
              resultId: result.id,
              attemptNumber: data.attemptNumber,
              value: 0,
              penalty: 0,
              status: AttemptStatus.SCRAMBLED,
              type,
            },
          });
      await logChanges(tx.db, { result: [result.id] });
      return attempt;
    });
  }

  async createOrUpdateScrambledAttempt(
    data: EnterAttemptDto,
    type: AttemptType,
    attemptNumber: number,
    finalData: any,
    device: Device,
    result: Result,
    judge?: Pick<Person, 'id'>,
    tx?: Tx,
  ) {
    const db = tx?.db ?? this.prisma;
    const scrambledAttempt = await db.attempt.findFirst({
      where: {
        resultId: result.id,
        attemptNumber: attemptNumber,
        type: type,
        status: AttemptStatus.SCRAMBLED,
      },
    });
    const newData = {
      attemptNumber: attemptNumber,
      sessionId: data.sessionId,
      status: data.isDelegate
        ? AttemptStatus.UNRESOLVED
        : AttemptStatus.STANDARD,
      type: type,
      solvedAt: data.solvedAt,
      penalty: finalData.penalty,
      value: finalData.value,
      originalTime: finalData.valueMs,
      inspectionTime: finalData.inspectionTime,
      judge: judge
        ? {
            connect: {
              id: judge.id,
            },
          }
        : undefined,
      device: {
        connect: {
          id: device.id,
        },
      },
      result: {
        connect: {
          id: result.id,
        },
      },
    };
    let attempt;
    if (scrambledAttempt) {
      attempt = await db.attempt.update({
        where: { id: scrambledAttempt.id },
        data: newData,
      });
    } else {
      attempt = await db.attempt.create({ data: newData });
    }
    // At the station's solve time, but never later than now: a station
    // clock running ahead would date the entry after a head-to-head match
    // it finished, and an edit after the match would then go unmarked
    const now = new Date();
    await this.attemptEditLogService.log(
      attempt,
      attempt.solvedAt && attempt.solvedAt < now ? attempt.solvedAt : now,
      null,
      'Original entry',
      tx,
    );
    return attempt;
  }

  async createAnExtraAttemptAnReplaceTheOriginalOne(
    data: any,
    originalId: string,
    tx?: Tx,
  ) {
    const extraAttempt = await this.createOrUpdateScrambledAttempt(
      data,
      AttemptType.EXTRA_ATTEMPT,
      data.attemptNumber,
      data,
      data.device,
      data.result,
      data.judge,
      tx,
    );

    const attempt = await (tx?.db ?? this.prisma).attempt.update({
      where: { id: originalId },
      data: { replacedBy: extraAttempt.attemptNumber },
    });
    await this.attemptEditLogService.log(
      attempt as AttemptSnapshot,
      new Date(),
      null,
      `Replaced by extra ${extraAttempt.attemptNumber}`,
      tx,
    );
    return extraAttempt;
  }

  async updateResolvedIncident(
    attemptId: string,
    judgeCardId: string,
    locale: string,
    tx: Tx,
  ) {
    const judge = await this.personService.getPersonByCardId(judgeCardId, tx);
    if (!judge) {
      return {
        message: getTranslation('judgeNotFound', locale),
        shouldResetTime: false,
        status: 404,
        error: true,
        errorDetails: { key: 'judgeNotFound', cardId: judgeCardId },
      };
    }
    const { judgeId, result } = await tx.db.attempt.findUniqueOrThrow({
      where: { id: attemptId },
      select: {
        judgeId: true,
        result: {
          select: { person: { select: { id: true, name: true } } },
        },
      },
    });
    // By person, not by card: a linked phone has an id of its own
    if (judge.id === result.person.id) {
      return {
        message: getTranslation('judgeIsCompetitor', locale),
        shouldResetTime: false,
        status: 400,
        error: true,
        errorDetails: {
          key: 'judgeIsCompetitor',
          competitorName: result.person.name,
        },
      };
    }
    // A resend after a lost reply names the same judge: nothing changes
    if (judge.id !== judgeId) {
      const updated = await tx.db.attempt.update({
        where: { id: attemptId },
        data: { judge: { connect: { id: judge.id } } },
      });
      await this.attemptEditLogService.log(
        updated as AttemptSnapshot,
        new Date(),
        null,
        'Judge scanned after the incident',
        tx,
      );
    }
    return {
      message: getTranslation('attemptEnteredAfterIncident', locale),
      status: 200,
      error: false,
    };
  }

  private enterResultToExternalService(resultId: string) {
    // Not awaited: the station shouldn't wait for an outside service
    this.resultService.sendResult(resultId).catch((e) => {
      this.logger.error('Error while sending the result');
      this.logger.error(e);
    });
  }

  private async dnsOtherAttempts(
    attemptNumber: number,
    maxAttempts: number,
    resultId: string,
    tx: Tx,
  ) {
    const now = new Date();
    for (let i = attemptNumber + 1; i <= maxAttempts; i++) {
      const created = await tx.db.attempt.create({
        data: {
          attemptNumber: i,
          status: AttemptStatus.STANDARD,
          type: AttemptType.STANDARD_ATTEMPT,
          penalty: DNS_VALUE,
          value: 0,
          solvedAt: now,
          result: { connect: { id: resultId } },
        },
      });
      await this.attemptEditLogService.log(
        created as AttemptSnapshot,
        now,
        null,
        'DNS auto-assigned',
        tx,
      );
    }
  }

  /** With no time left, nothing more can be solved: DNS whatever remains */
  private async dnsRemainingAttempts(
    resultId: string,
    maxAttempts: number,
    tx: Tx,
  ) {
    const attempts = await tx.db.attempt.findMany({
      where: { resultId, status: { not: AttemptStatus.SCRAMBLED } },
    });
    const now = new Date();
    let extraNumber = getNextExtraNumber(attempts) - 1;
    for (const original of getAttemptsWaitingForExtra(attempts)) {
      extraNumber++;
      const created = await tx.db.attempt.create({
        data: {
          attemptNumber: extraNumber,
          status: AttemptStatus.STANDARD,
          type: AttemptType.EXTRA_ATTEMPT,
          penalty: DNS_VALUE,
          value: 0,
          solvedAt: now,
          result: { connect: { id: resultId } },
        },
      });
      await this.attemptEditLogService.log(
        created as AttemptSnapshot,
        now,
        null,
        'DNS auto-assigned',
        tx,
      );
      const replaced = await tx.db.attempt.update({
        where: { id: original.id },
        data: { replacedBy: extraNumber },
      });
      await this.attemptEditLogService.log(
        replaced as AttemptSnapshot,
        now,
        null,
        `Replaced by extra ${extraNumber}`,
        tx,
      );
    }
    const lastAttempt = getSortedStandardAttempts(attempts).at(-1);
    await this.dnsOtherAttempts(
      lastAttempt?.attemptNumber ?? 0,
      maxAttempts,
      resultId,
      tx,
    );
  }

  /** The round's result once the competitor has no attempts left, else null */
  private async getFinishedRoundResultText(
    resultId: string,
    roundInfo: any,
    tx: Tx,
  ) {
    const attempts = await tx.db.attempt.findMany({
      where: { resultId },
    });
    const countingAttempts = getCountingAttempts(attempts);
    const cutoffAttempts = roundInfo.cutoff?.numberOfAttempts;
    const stoppedAtCutoff =
      cutoffAttempts &&
      countingAttempts.length === cutoffAttempts &&
      !checkCutoff(
        countingAttempts,
        roundInfo.cutoff.resultValue,
        cutoffAttempts,
      );
    const isFinished =
      stoppedAtCutoff ||
      countingAttempts.length === getMaxAttempts(roundInfo.format);
    return isFinished
      ? getRoundResultText(countingAttempts, roundInfo.format)
      : null;
  }

  private notifyDelegate(
    deviceName: string,
    competitorName: string,
    locale: string,
    attemptId: string,
    tx: Tx,
  ) {
    tx.afterCommit(() =>
      this.appGateway.handleNewIncident(deviceName, competitorName, attemptId),
    );
    return {
      message: getTranslation('delegateWasNotified', locale),
      status: 200,
      error: false,
    };
  }

  private async getValidatedData(
    personId: string,
    wcifRoundInfo: any,
    newAttemptData: any,
    tx: Tx,
  ) {
    const submittedAttempts = await this.resultService.getSubmittedAttempts(
      wcifRoundInfo.id,
      personId,
      tx,
    );
    const dataToReturn: any = newAttemptData;
    let limitPassed = true;
    let cutoffPassed = true;

    if (wcifRoundInfo.timeLimit.cumulativeRoundIds.length > 0) {
      if (
        !(await this.resultService.checkCumulativeLimit(
          personId,
          wcifRoundInfo.timeLimit,
          [...submittedAttempts, newAttemptData],
          tx,
        ))
      ) {
        limitPassed = false;
        dataToReturn.penalty = -1;
        dataToReturn.dnsOther = true;
      }
    }
    if (wcifRoundInfo.timeLimit.centiseconds > 0) {
      if (
        !checkAttemptLimit(
          newAttemptData.value,
          wcifRoundInfo.timeLimit.centiseconds,
        )
      ) {
        limitPassed = false;
        dataToReturn.penalty = -1;
      }
    }
    if (wcifRoundInfo.cutoff) {
      if (
        !checkCutoff(
          submittedAttempts,
          wcifRoundInfo.cutoff.resultValue,
          wcifRoundInfo.cutoff.numberOfAttempts,
        )
      ) {
        cutoffPassed = false;
        dataToReturn.penalty = 0;
      }
    }

    return {
      ...dataToReturn,
      limitPassed: limitPassed,
      cutoffPassed: cutoffPassed,
      attemptNumber: submittedAttempts.length + 1,
    };
  }
}
