import { randomBytes } from 'crypto';
import { Client } from 'pg';

import { found } from '../../src/test-utils/found';

/**
 * A database of its own for each test, never the one the other specs use.
 * Call in a describe block: `db` and `url` are set for each test.
 */
export const scratchDatabase = (prefix: string) => {
  const admin = new Client({ connectionString: process.env.DATABASE_URL });
  const scratch = { db: undefined as unknown as Client, url: '' };
  let name: string;

  beforeAll(() => admin.connect());
  afterAll(() => admin.end());

  beforeEach(async () => {
    name = `${prefix}_${randomBytes(4).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${name}`);
    const url = new URL(found(process.env.DATABASE_URL, 'DATABASE_URL'));
    url.pathname = `/${name}`;
    scratch.url = url.toString();
    scratch.db = new Client({ connectionString: scratch.url });
    await scratch.db.connect();
  });

  afterEach(async () => {
    await scratch.db.end();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
  });

  return scratch;
};
