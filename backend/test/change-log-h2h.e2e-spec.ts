import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';
import { Competition } from 'wcif-helpers';

import { disconnectSeedDb, seedH2hBracket } from '../prisma/seed/seed-test';
import { Prisma } from '../src/generated/prisma/client';
import { found } from '../src/test-utils/found';
import { createTestApp } from './helpers/app.helper';
import { chainedLog } from './helpers/change-log.helper';
import {
  createRoleUsers,
  deleteSetupUsers,
  TestUser,
} from './helpers/setup-roles.helper';

const SUFFIX = 'change-log-h2h';

interface MatchView {
  id: string;
  matchNumber: number;
  sideA: { entrantId: string | null };
  sideB: { entrantId: string | null };
  sets: {
    setNumber: number;
    points: { id: string; attemptA: { id: string } | null }[];
  }[];
}

interface View {
  bracket: {
    entrants: { id: string; person: { id: string } }[];
    matches: MatchView[];
  };
}

interface LoggedAttempt {
  id: string;
  status: string;
  replacedBy: number | null;
  edits: { comment: string }[];
}

interface LoggedResult {
  personId: string;
  roundId: string;
  attempts: LoggedAttempt[];
}

/** Sets of 5 scrambles and 2 extras */
const scrambleSet = (roundId: string, set: string) => ({
  roundId,
  set,
  scrambles: [
    ...Array.from({ length: 5 }, (_, i) => ({
      num: i + 1,
      encryptedScramble: `encrypted-${set}-${i + 1}`,
      isExtra: false,
    })),
    ...Array.from({ length: 2 }, (_, i) => ({
      num: i + 1,
      encryptedScramble: `encrypted-${set}-e${i + 1}`,
      isExtra: true,
    })),
  ],
});

/** What head-to-head actions write to the change log */
describe('Change log of head-to-head matches (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let users: Record<'DELEGATE' | 'STAGE_LEADER' | 'STAFF', TestUser>;
  let originalWcif: Prisma.JsonValue;
  let roundId: string;
  let seeds: string[];

  const server = () => app.getHttpServer();
  const as = (user: TestUser) => ({
    Authorization: `Bearer ${user.token}`,
  });
  const getView = async () =>
    (
      await request(server())
        .get(`/h2h/${roundId}`)
        .set(as(users.STAFF))
        .expect(200)
    ).body as View;
  const semi = async () => {
    const view = await getView();
    const match = found(
      view.bracket.matches.find((m) => m.matchNumber === 1),
      'semifinal 1',
    );
    const personOf = (entrantId: string | null) =>
      found(
        view.bracket.entrants.find((e) => e.id === entrantId),
        'entrant',
      ).person.id;
    return {
      match,
      a: personOf(match.sideA.entrantId),
      b: personOf(match.sideB.entrantId),
    };
  };
  const pointsOf = (match: MatchView) =>
    found(
      match.sets.find((set) => set.setNumber === 1),
      'set 1',
    ).points;
  const enter = (personId: string, value: number) =>
    request(server())
      .post('/attempt')
      .set(as(users.DELEGATE))
      .send({
        attemptNumber: 99,
        value,
        penalty: 0,
        roundId,
        competitorId: personId,
        status: 'STANDARD',
        type: 'STANDARD_ATTEMPT',
      })
      .expect(201);
  const point = async (a: string, b: string) => {
    await enter(a, 1000);
    await enter(b, 1100);
  };

  const lastSeq = async () =>
    (await (await chainedLog(db)).aggregate({ _max: { seq: true } }))._max
      .seq ?? 0n;
  const entriesAfter = async (seq: bigint) =>
    (await chainedLog(db)).findMany({
      where: { seq: { gt: seq } },
      orderBy: { seq: 'asc' },
    });
  const resultIdOf = async (personId: string) =>
    (
      await db.result.findFirstOrThrow({
        where: { personId, roundId },
        select: { id: true },
      })
    ).id;
  /** The last entry of the result after `seq` */
  const loggedResult = async (seq: bigint, personId: string) => {
    const resultId = await resultIdOf(personId);
    const entries = (await entriesAfter(seq)).filter(
      (entry) => entry.entity === 'result' && entry.entityId === resultId,
    );
    return found(entries[entries.length - 1], `result entry of ${personId}`)
      .data as unknown as LoggedResult;
  };

  const setUpBracket = async () => {
    await request(server())
      .post(`/h2h/${roundId}`)
      .set(as(users.DELEGATE))
      .send({ size: 4, setsToWin: {} })
      .expect(201);
    await request(server())
      .put(`/h2h/${roundId}/seeds`)
      .set(as(users.DELEGATE))
      .send({ personIds: seeds })
      .expect(200);
    await request(server())
      .post('/scramble-set/import')
      .set(as(users.DELEGATE))
      .send({
        scrambleSets: ['A', 'B', 'C', 'D', 'E', 'F'].map((set) =>
          scrambleSet(roundId, set),
        ),
      })
      .expect(201);
    const { match } = await semi();
    await request(server())
      .post(`/h2h/match/${match.id}/start`)
      .set(as(users.STAGE_LEADER))
      .expect(200);
  };
  const extra = (pointId: string) =>
    request(server())
      .post(`/h2h/point/${pointId}/extra`)
      .set(as(users.DELEGATE))
      .send({ comment: 'The scramble was wrong' })
      .expect(200);

  const clean = async () => {
    // Points hold their attempts and scrambles, so the bracket goes first
    await db.h2hBracket.deleteMany();
    await db.result.deleteMany({ where: { roundId } });
    await db.scrambleSet.deleteMany({ where: { roundId } });
  };

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    await deleteSetupUsers(db, SUFFIX);
    users = await createRoleUsers(app, db, SUFFIX);
    const competition = found(
      await db.competition.findFirst(),
      'seeded competition',
    );
    originalWcif = competition.wcif;
    const wcif = competition.wcif as unknown as Competition;
    const round = found(
      wcif.events.flatMap((e) => e.rounds).find((r) => r.format === 'h'),
      'a head-to-head round in the dummy WCA competition',
    );
    roundId = round.id;
    const eventId = roundId.split('-r')[0];
    const registrantIds = wcif.persons
      .filter(
        (p) =>
          p.registration?.status === 'accepted' &&
          p.registration.eventIds.includes(eventId as never),
      )
      .map((p) => p.registrantId);
    seeds = (
      await db.person.findMany({
        where: { registrantId: { in: registrantIds } },
        orderBy: { registrantId: 'asc' },
        take: 4,
      })
    ).map((person) => person.id);
    expect(seeds).toHaveLength(4);
  }, 30000);

  beforeEach(async () => {
    await clean();
  });

  afterAll(async () => {
    await clean();
    await seedH2hBracket(originalWcif as unknown as Competition);
    await disconnectSeedDb();
    await deleteSetupUsers(db, SUFFIX);
    await app.close();
  }, 30000);

  it('logs both results when a point gets an extra', async () => {
    await setUpBracket();
    const { a, b } = await semi();
    await point(a, b);
    const decided = pointsOf((await semi()).match)[0];
    const before = await lastSeq();

    await extra(decided.id);

    for (const personId of [a, b]) {
      const result = await loggedResult(before, personId);
      expect(result).toMatchObject({ personId, roundId });
      expect(result.attempts).toHaveLength(1);
      expect(result.attempts[0]).toMatchObject({
        status: 'extra_given',
        replacedBy: null,
      });
      expect(result.attempts[0].edits.map((edit) => edit.comment)).toContain(
        'Extra granted on the point, for both competitors',
      );
    }
  });

  it('logs the attempts a retirement calls off, and a reopen puts back', async () => {
    await setUpBracket();
    const { a, b, match } = await semi();
    await point(a, b);
    await point(a, b);
    await extra(pointsOf((await semi()).match)[1].id);

    const beforeRetire = await lastSeq();
    await request(server())
      .post(`/h2h/match/${match.id}/retire`)
      .set(as(users.DELEGATE))
      .send({ side: 'A', comment: 'Left the venue' })
      .expect(200);
    for (const personId of [a, b]) {
      const result = await loggedResult(beforeRetire, personId);
      expect(result.attempts.map((attempt) => attempt.status)).toEqual([
        'standard',
        'voided',
      ]);
    }

    const beforeReopen = await lastSeq();
    await request(server())
      .post(`/h2h/match/${match.id}/reopen`)
      .set(as(users.DELEGATE))
      .send({ comment: 'Retired by mistake' })
      .expect(200);
    for (const personId of [a, b]) {
      const result = await loggedResult(beforeReopen, personId);
      expect(result.attempts.map((attempt) => attempt.status)).toEqual([
        'standard',
        'extra_given',
      ]);
    }
  });

  it('logs the result when a re-race is deleted and the replaced race waits again', async () => {
    await setUpBracket();
    const { a, b } = await semi();
    await point(a, b);
    await extra(pointsOf((await semi()).match)[0].id);
    await enter(a, 1300);
    const reraced = found(
      pointsOf((await semi()).match)[0].attemptA,
      're-race',
    );
    const replaced = await db.attempt.findFirstOrThrow({
      where: { result: { personId: a, roundId }, attemptNumber: 1 },
    });
    expect(replaced.replacedBy).toBe(2);
    const before = await lastSeq();

    await request(server())
      .delete(`/attempt/${reraced.id}`)
      .set(as(users.DELEGATE))
      .expect(200);

    const result = await loggedResult(before, a);
    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]).toMatchObject({
      id: replaced.id,
      status: 'extra_given',
      replacedBy: null,
    });
  });

  it('logs no result when a bracket with no attempts is deleted', async () => {
    await setUpBracket();
    const before = await lastSeq();

    await request(server())
      .delete(`/h2h/${roundId}`)
      .set(as(users.DELEGATE))
      .expect(204);

    const results = (await entriesAfter(before)).filter(
      (entry) => entry.entity === 'result',
    );
    expect(results).toEqual([]);
  });
});
