import { execFileSync } from 'child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  applySchema,
  readSchemaSql,
  SchemaRefused,
  SchemaSql,
} from 'src/db/apply-schema';

import { scratchDatabase } from './helpers/scratch-database.helper';

// Images before the schema version was recorded ran `prisma db push` at every
// start. These tests set databases up the same way, from each schema.prisma
// in the git history, and check that apply-schema adopts them with the SQL
// scripts/schema-sql.mjs generates. Needs the full git history and takes
// about a minute, so it isn't part of test:e2e: `npm run test:schema-history`,
// run by the Schema workflow.

const backend = join(__dirname, '..');
const prismaBin = join(backend, 'node_modules/prisma/build/index.js');

// The oldest schema schema-sql.mjs generates for (its FIRST_COMMIT, the
// upgrade to Prisma 7), and the last one images set up with `db push` (#751)
const OLDEST_COMMIT = 'e5576a5acc3cbb96018bcc036f973a49f043036c';
const LAST_DB_PUSH_COMMIT = '600f6136f7b1ebe76b67db6226c702e59c49bbc0';

const run = (args: string[], env: Record<string, string> = {}) =>
  execFileSync(process.execPath, args, {
    cwd: backend,
    encoding: 'utf8',
    env: {
      ...process.env,
      CHECKPOINT_DISABLE: '1',
      PRISMA_HIDE_UPDATE_MESSAGE: '1',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const prisma = (args: string[], env: Record<string, string> = {}) =>
  run([prismaBin, ...args], env);

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: backend, encoding: 'utf8' });

// Generated while the tests are collected, so each version gets a test
const work = mkdtempSync(join(tmpdir(), 'fkmtime-db-push-'));
const sqlDir = join(work, 'sql');
const historyDir = join(work, 'schemas');
run(['scripts/schema-sql.mjs', 'create'], { SCHEMA_SQL_DIR: sqlDir });
run(['scripts/schema-sql.mjs', 'upgrades'], { SCHEMA_SQL_DIR: sqlDir });
run(['scripts/schema-sql.mjs', 'history', historyDir]);

const sql: SchemaSql = readSchemaSql(sqlDir);
const versions = readdirSync(historyDir).map((f) => f.replace(/\.prisma$/, ''));
const schemaFile = (version: string) => join(historyDir, `${version}.prisma`);
const versionAt = (commit: string) =>
  versions.find(
    (v) =>
      readFileSync(schemaFile(v), 'utf8') ===
      git('show', `${commit}:backend/prisma/schema.prisma`),
  );

/** The SQL that builds `version` from empty: equal for versions with the same tables */
const shapeSql = (version: string) =>
  version === sql.version
    ? sql.create
    : readFileSync(join(sqlDir, `shape-${version}.sql`), 'utf8');

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('adopting a database set up by `prisma db push`', () => {
  const scratch = scratchDatabase('fkmtime_db_push');

  const dbPush = (version: string) =>
    prisma([
      'db',
      'push',
      '--schema',
      schemaFile(version),
      '--url',
      scratch.url,
    ]);

  /** Throws when the database differs from the current schema */
  const matchesCurrentSchema = () => {
    prisma(
      [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      { DATABASE_URL: scratch.url },
    );
    return true;
  };

  it('knows every schema from the oldest to the current one', () => {
    expect(versions).toContain(sql.version);
    expect(versionAt(OLDEST_COMMIT)).toBeDefined();
    expect(versionAt(LAST_DB_PUSH_COMMIT)).toBeDefined();
    expect(sql.shapes().map((s) => s.version)).toEqual(
      versions.filter((v) => v !== sql.version).sort(),
    );
  });

  it.each(versions)(
    'adopts schema %s and brings it to the current one',
    async (version) => {
      dbPush(version);

      const change = await applySchema(scratch.db, sql);

      expect(change.kind).toBe('adopted');
      // A version can match one with the same tables; the current one first
      if (change.kind === 'adopted' && change.from !== version) {
        expect(shapeSql(change.from)).toBe(shapeSql(version));
      }
      expect(matchesCurrentSchema()).toBe(true);
      expect(await applySchema(scratch.db, sql)).toEqual({
        kind: 'unchanged',
        version: sql.version,
      });
    },
  );

  it('keeps the data of a database `db push` upgraded from the oldest schema', async () => {
    // As an instance updated by pulling images, each running `db push`
    const oldest = versionAt(OLDEST_COMMIT);
    const last = versionAt(LAST_DB_PUSH_COMMIT);
    if (!oldest || !last) throw new Error('No schemas to test with');
    dbPush(oldest);
    await scratch.db.query(
      `INSERT INTO "users" ("id", "username", "updated_at") VALUES ('u1', 'invented-admin', now())`,
    );
    await scratch.db.query(
      `INSERT INTO "person" ("id", "name", "registrant_id") VALUES ('p1', 'Invented Competitor', 7)`,
    );
    dbPush(last);

    expect(await applySchema(scratch.db, sql)).toMatchObject({
      kind: 'adopted',
      version: sql.version,
    });

    expect(matchesCurrentSchema()).toBe(true);
    expect(
      (await scratch.db.query('SELECT id, username FROM "users"')).rows,
    ).toEqual([{ id: 'u1', username: 'invented-admin' }]);
    expect(
      (await scratch.db.query('SELECT id, name, registrant_id FROM "person"'))
        .rows,
    ).toEqual([{ id: 'p1', name: 'Invented Competitor', registrant_id: 7 }]);
  });

  it.each([
    ['an extra column', 'ALTER TABLE "users" ADD COLUMN "nickname" TEXT'],
    ['a missing column', 'ALTER TABLE "users" DROP COLUMN "avatar_url"'],
  ])('refuses a database with %s', async (_, change) => {
    dbPush(sql.version);
    await scratch.db.query(change);

    await expect(applySchema(scratch.db, sql)).rejects.toThrow(SchemaRefused);
  });
});
