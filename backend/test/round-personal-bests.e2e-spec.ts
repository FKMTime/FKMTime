import { INestApplication } from '@nestjs/common';
import { DbService } from 'src/db/db.service';
import * as request from 'supertest';

import { Person } from '../src/generated/prisma/client';
import { createTestApp } from './helpers/app.helper';
import {
  createTestPersons,
  deleteTestPersons,
} from './helpers/competition-day.helper';

const PREFIX = 'e2e-round-bests';
const REGISTRANT_IDS = [9701, 9702, 9703, 9704];
const FIRST = '333-r1';
const SECOND = '333-r2';

describe('Personal bests of a round (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let persons: Person[];

  const enter = async (
    person: Person,
    roundId: string,
    values: number[],
    removedAt: Date | null = null,
  ) =>
    db.result.create({
      data: {
        personId: person.id,
        eventId: '333',
        roundId,
        removedAt,
        attempts: {
          create: values.map((value, i) => ({
            attemptNumber: i + 1,
            value,
            penalty: 0,
            solvedAt: new Date(),
          })),
        },
      },
    });

  const read = async (roundId: string) =>
    (
      await request(app.getHttpServer())
        .get(`/result/public/round/${roundId}/personal-bests`)
        .expect(200)
    ).body as {
      person: { id: string; registrantId: number | null };
      personalBest: unknown;
      career: unknown;
    }[];
  const of = async (roundId: string, person: Person) =>
    (await read(roundId)).find((entry) => entry.person.id === person.id);

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    persons = await createTestPersons(db, PREFIX, REGISTRANT_IDS);
  });

  afterAll(async () => {
    await deleteTestPersons(db, { registrantIds: REGISTRANT_IDS });
    await app.close();
  });

  it('gives the bests from earlier rounds, without the round itself', async () => {
    const [person] = persons;
    await enter(person, FIRST, [1300, 1200, 1100, 1400, 1500]);
    await enter(person, SECOND, [900]);

    expect(await of(SECOND, person)).toEqual({
      person: {
        id: person.id,
        name: person.name,
        wcaId: null,
        registrantId: person.registrantId,
        countryIso2: person.countryIso2,
        canCompete: true,
      },
      personalBest: { single: 1100, average: 1300 },
      // Created on site: nobody knows what they did before
      career: null,
    });
    expect((await of(FIRST, person))?.personalBest).toEqual({
      single: null,
      average: null,
    });
  });

  it('tells a career of zeros from one that is unknown', async () => {
    const [, known, unknown] = persons;
    await enter(known, FIRST, [1000]);
    await enter(unknown, FIRST, [1000]);
    await db.wcaCareer.create({
      data: {
        personId: known.id,
        competitions: 7,
        podiums: 0,
        nationalRecords: 2,
        continentalRecords: 0,
        worldRecords: 0,
        fetchedAt: new Date(),
      },
    });

    expect((await of(FIRST, known))?.career).toEqual({
      competitions: 7,
      podiums: 0,
      records: { national: 2, continental: 0, world: 0 },
    });
    expect((await of(FIRST, unknown))?.career).toBeNull();
  });

  it('lists people who have not started, but not removed results', async () => {
    const removed = persons[3];
    await enter(removed, SECOND, [1000], new Date());

    expect(await of(SECOND, removed)).toBeUndefined();

    const { wcif } = await db.competition.findFirstOrThrow();
    const registered = (
      wcif as unknown as {
        persons: {
          registrantId: number | null;
          registration?: { eventIds: string[] };
        }[];
      }
    ).persons.filter((p) => p.registration?.eventIds.includes('333'));
    expect(registered.length).toBeGreaterThan(0);
    const listed = new Set(
      (await read(FIRST)).map((entry) => entry.person.registrantId),
    );
    for (const { registrantId } of registered) {
      expect(listed.has(registrantId)).toBe(true);
    }
  });

  it('is empty for a round the competition does not have', async () => {
    expect(await read('333-r9')).toEqual([]);
  });
});
