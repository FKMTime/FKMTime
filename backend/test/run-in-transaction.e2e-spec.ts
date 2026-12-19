import { INestApplication } from '@nestjs/common';
import { DbService, runInTransaction, Tx } from 'src/db/db.service';

import { createTestApp } from './helpers/app.helper';

const ROOM_NAME = 'e2e-deadlock room';

const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

type Lock = (tx: Tx, id: string) => Promise<unknown>;

/** A raw query fails with P2010, a model query with P2034 */
const LOCKS: Array<[string, Lock]> = [
  [
    'raw query',
    ({ db }, id) =>
      db.$queryRaw`SELECT 1 FROM room WHERE id = ${id} FOR UPDATE`,
  ],
  [
    'model query',
    ({ db }, id) =>
      db.room.update({ where: { id }, data: { color: '#abcdef' } }),
  ],
];

describe('runInTransaction (e2e)', () => {
  let app: INestApplication;
  let db: DbService;
  let rooms: [string, string];

  beforeAll(async () => {
    ({ app, db } = await createTestApp());
    const create = async (name: string) =>
      (
        await db.room.create({
          data: {
            name: `${ROOM_NAME} ${name}`,
            color: '#123456',
            currentGroupIds: [],
          },
        })
      ).id;
    rooms = [await create('a'), await create('b')];
  });

  afterAll(async () => {
    await db.room.deleteMany({ where: { name: { startsWith: ROOM_NAME } } });
    await app.close();
  });

  it.each(LOCKS)(
    'retries a transaction that lost a deadlock (%s)',
    async (_, lock) => {
      const locked = [gate(), gate()];
      const tries = [0, 0];
      const ran: string[] = [];
      // Each locks one room, waits until the other has locked the other
      // room, then locks that one too: Postgres aborts one of them
      const write = (me: 0 | 1) =>
        runInTransaction(db, async (tx) => {
          const attempt = ++tries[me];
          tx.afterCommit(() => ran.push(`${me}:${attempt}`));
          await lock(tx, rooms[me]);
          if (attempt === 1) {
            locked[me].open();
            await locked[1 - me].opened;
          }
          await lock(tx, rooms[1 - me]);
        });

      await Promise.all([write(0), write(1)]);

      // One won on its first try, the other on its second
      expect([...tries].sort()).toEqual([1, 2]);
      const loser = tries[0] === 2 ? 0 : 1;
      // Each effect ran once, and none of the aborted try's did
      expect(ran.sort()).toEqual([`${1 - loser}:1`, `${loser}:2`].sort());
    },
  );
});
