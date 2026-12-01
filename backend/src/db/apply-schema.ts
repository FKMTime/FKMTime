import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { Client, ClientBase } from 'pg';

/**
 * Brings the database to the schema this build was made with, without the
 * Prisma CLI: the image carries SQL that CI generated from schema.prisma
 * (scripts/schema-sql.mjs), so no Prisma engine or OpenSSL ships in it.
 *
 * - `create.sql` builds the whole schema in an empty database.
 * - `from-<version>.sql` takes a database on an earlier schema straight to
 *   this one, for an image pulled mid-competition.
 * - `version` names this build's schema: the SHA-256 of schema.prisma.
 * - `shape-<version>.sql` builds an earlier version in an empty database: what
 *   `prisma db push` built for it, which images before the version was
 *   recorded ran at every start. A database with tables but no recorded
 *   version is adopted as the version whose shape it has (see `shapeOf`).
 *
 * The database records its version in fkmtime.schema_version, outside the
 * public schema so Prisma's own tools (db push, migrate diff) never see it.
 *
 * Dev and CI keep `prisma db push`; this runs only where the Prisma CLI isn't
 * installed: the image (entrypoint.sh) and preview environments.
 */

/** Held while applying, so two processes never change one database at once */
const LOCK_ID = 'fkmtime-apply-schema';

export type SchemaChange =
  | { kind: 'created'; version: string }
  | { kind: 'upgraded'; from: string; version: string }
  /** A database `prisma db push` set up, found on schema `from` */
  | { kind: 'adopted'; from: string; version: string }
  | { kind: 'unchanged'; version: string };

/** Thrown when this build can't bring the database to its schema */
export class SchemaRefused extends Error {}

export interface SchemaSql {
  version: string;
  create: string;
  /** The script from an earlier version, or undefined when there is none */
  from: (version: string) => string | undefined;
  /** The SQL that builds each earlier version in an empty database */
  shapes: () => Array<{ version: string; create: string }>;
}

/** Reads the SQL scripts CI generated into `dir` */
export const readSchemaSql = (dir: string): SchemaSql => {
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  return {
    version: read('version').trim(),
    create: read('create.sql'),
    from: (version) => {
      // Versions are hex digests; anything else never names a file
      if (!/^[0-9a-f]{64}$/.test(version)) return undefined;
      const file = join(dir, `from-${version}.sql`);
      return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    },
    shapes: () =>
      readdirSync(dir)
        .map((name) => /^shape-([0-9a-f]{64})\.sql$/.exec(name)?.[1])
        .filter((version) => version !== undefined)
        .sort()
        .map((version) => ({
          version,
          create: read(`shape-${version}.sql`),
        })),
  };
};

const inTransaction = async (db: ClientBase, work: () => Promise<void>) => {
  await db.query('BEGIN');
  try {
    await work();
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

const recordedVersion = async (db: ClientBase): Promise<string | undefined> => {
  const table = await db.query<{ exists: boolean }>(
    "SELECT to_regclass('fkmtime.schema_version') IS NOT NULL AS exists",
  );
  if (!table.rows[0].exists) return undefined;
  const row = await db.query<{ version: string }>(
    'SELECT version FROM fkmtime.schema_version',
  );
  return row.rows[0]?.version;
};

const publicTableCount = async (db: ClientBase) => {
  const result = await db.query<{ count: string }>(
    "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'",
  );
  return Number(result.rows[0].count);
};

const recordVersion = async (db: ClientBase, version: string) => {
  await db.query('CREATE SCHEMA IF NOT EXISTS fkmtime');
  await db.query(
    'CREATE TABLE IF NOT EXISTS fkmtime.schema_version (version text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  await db.query('DELETE FROM fkmtime.schema_version');
  await db.query('INSERT INTO fkmtime.schema_version (version) VALUES ($1)', [
    version,
  ]);
};

/**
 * The shape of the tables in schema `namespace`, as sorted lines: what has to
 * match for an upgrade script written for one database to work on another.
 *
 * - each table, by name
 * - each column: table, name, type, NOT NULL, default
 * - each constraint other than NOT NULL (primary keys, foreign keys with
 *   their actions, unique and check constraints): table, name, definition
 * - each index: table, name, whether unique, method and columns
 * - each enum: name and values
 *
 * Sorting makes it independent of the order things were created in: `db push`
 * adds a new column at the end of its table and a new enum value at the end of
 * its enum, where a fresh database has them in schema order. Names are kept:
 * upgrade scripts name the constraints and indexes they drop.
 *
 * Types, defaults and definitions are printed by Postgres itself, with
 * `namespace` as the search path so nothing in it is printed schema-qualified.
 * Both sides of a comparison are printed by the same server, so how a version
 * of Postgres prints them doesn't matter. Owners, privileges, storage,
 * statistics, sequences (a serial column's default names its own), views,
 * functions and triggers are left out: `db push` doesn't create the last
 * three, and the rest doesn't change what an upgrade script does.
 *
 * Runs in the caller's transaction and changes its search path.
 */
export async function shapeOf(
  db: ClientBase,
  namespace: string,
): Promise<string[]> {
  await db.query(`SET LOCAL search_path TO ${namespace}`);
  const result = await db.query<{ line: string }>(
    `WITH tables AS (
       SELECT c.oid, c.relname FROM pg_class c
       WHERE c.relnamespace = $1::regnamespace AND c.relkind IN ('r', 'p')
     )
     SELECT 'table ' || quote_ident(t.relname) AS line FROM tables t
     UNION ALL
     SELECT 'column ' || quote_ident(t.relname) || '.' || quote_ident(a.attname)
       || ' ' || format_type(a.atttypid, a.atttypmod)
       || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
       || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '')
     FROM tables t
     JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
     LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     UNION ALL
     SELECT 'constraint ' || quote_ident(t.relname) || ' ' || quote_ident(k.conname)
       || ' ' || pg_get_constraintdef(k.oid)
     FROM tables t JOIN pg_constraint k ON k.conrelid = t.oid
     -- Postgres 18 records NOT NULL as a constraint too; the column has it
     WHERE k.contype <> 'n'
     UNION ALL
     -- pg_get_indexdef qualifies the table whatever the search path, so only
     -- the part from USING on is its own
     SELECT 'index ' || quote_ident(t.relname) || ' ' || quote_ident(x.relname)
       || CASE WHEN i.indisunique THEN ' UNIQUE' ELSE '' END
       || substring(pg_get_indexdef(i.indexrelid) FROM ' USING .*$')
     FROM tables t
     JOIN pg_index i ON i.indrelid = t.oid
     JOIN pg_class x ON x.oid = i.indexrelid
     UNION ALL
     SELECT 'enum ' || quote_ident(e.typname) || ' ('
       || (SELECT string_agg(quote_literal(v.enumlabel), ', ' ORDER BY v.enumlabel)
           FROM pg_enum v WHERE v.enumtypid = e.oid) || ')'
     FROM pg_type e
     WHERE e.typnamespace = $1::regnamespace AND e.typtype = 'e'`,
    [namespace],
  );
  return result.rows.map((r) => r.line).sort();
}

/** Built and measured inside a savepoint, so nothing of it is left behind */
const PROBE_SCHEMA = 'fkmtime_shape_probe';

/** The shape `create` builds, measured by building it and rolling it back */
const shapeOfSql = async (db: ClientBase, create: string) => {
  await db.query('SAVEPOINT shape_probe');
  try {
    await db.query(`CREATE SCHEMA ${PROBE_SCHEMA}`);
    await db.query(`SET LOCAL search_path TO ${PROBE_SCHEMA}`);
    await db.query(create);
    return await shapeOf(db, PROBE_SCHEMA);
  } finally {
    await db.query('ROLLBACK TO SAVEPOINT shape_probe');
  }
};

const sameShape = (a: string[], b: string[]) =>
  a.length === b.length && a.every((line, i) => line === b[i]);

/** What `expected` has that `actual` lacks, and the other way round */
const shapeDifference = (actual: string[], expected: string[]) => {
  const has = new Set(actual);
  const wants = new Set(expected);
  return [
    ...expected.filter((l) => !has.has(l)).map((l) => `missing: ${l}`),
    ...actual.filter((l) => !wants.has(l)).map((l) => `unexpected: ${l}`),
  ];
};

/**
 * Finds the version a database set up by `prisma db push` is on, from the
 * shape of its public schema. The current version is tried first, so a
 * database matching it and an earlier version with the same tables needs no
 * upgrade. Runs in the caller's transaction.
 */
async function adoptedVersion(db: ClientBase, sql: SchemaSql) {
  const actual = await shapeOf(db, 'public');
  const candidates = [
    { version: sql.version, create: sql.create },
    ...sql.shapes(),
  ];
  // Versions that changed nothing in the database share their SQL
  const measured = new Map<string, string[]>();
  let closest: { version: string; difference: string[] } | undefined;
  for (const { version, create } of candidates) {
    const expected = measured.get(create) ?? (await shapeOfSql(db, create));
    measured.set(create, expected);
    if (sameShape(actual, expected)) return version;
    const difference = shapeDifference(actual, expected);
    if (!closest || difference.length < closest.difference.length) {
      closest = { version, difference };
    }
  }
  const shown = closest?.difference.slice(0, 10) ?? [];
  const more = (closest?.difference.length ?? 0) - shown.length;
  throw new SchemaRefused(
    'The database has tables but no recorded schema version, and they match none of the ' +
      `${candidates.length} schemas this build can upgrade from, so it was set up by hand or by an image older than this build knows. ` +
      (closest
        ? `The closest is schema ${closest.version}, which differs in:\n` +
          shown.map((l) => `  ${l}\n`).join('') +
          (more > 0 ? `  and ${more} more\n` : '')
        : '') +
      'Start this competition on a fresh database: point DATABASE_URL at an empty one and the schema is created at start. ' +
      'If the data in this one is needed, export it first with the image it was last used with.',
  );
}

/**
 * Creates or upgrades the schema of the database `db` is connected to. Each
 * change runs in one transaction, so a failed upgrade leaves the database on
 * the version it was on.
 */
export async function applySchema(
  db: ClientBase,
  sql: SchemaSql,
): Promise<SchemaChange> {
  await db.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_ID]);
  try {
    const current = await recordedVersion(db);
    if (current === sql.version) {
      return { kind: 'unchanged', version: sql.version };
    }

    if (current === undefined) {
      if ((await publicTableCount(db)) > 0) {
        let from = '';
        await inTransaction(db, async () => {
          from = await adoptedVersion(db, sql);
          if (from !== sql.version) {
            const upgrade = sql.from(from);
            if (upgrade === undefined) {
              throw new SchemaRefused(
                `The database was set up by \`prisma db push\` on schema ${from}, but this build has no upgrade script from it. ` +
                  'Start this competition on a fresh database.',
              );
            }
            await db.query(upgrade);
          }
          await recordVersion(db, sql.version);
        });
        return { kind: 'adopted', from, version: sql.version };
      }
      await inTransaction(db, async () => {
        await db.query(sql.create);
        await recordVersion(db, sql.version);
      });
      return { kind: 'created', version: sql.version };
    }

    const upgrade = sql.from(current);
    if (upgrade === undefined) {
      throw new SchemaRefused(
        `This build can't upgrade the database from schema ${current} to ${sql.version}: ` +
          'no upgrade script was generated for that version. Start this competition on a fresh database.',
      );
    }
    await inTransaction(db, async () => {
      await db.query(upgrade);
      await recordVersion(db, sql.version);
    });
    return { kind: 'upgraded', from: current, version: sql.version };
  } finally {
    await db.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_ID]);
  }
}

const describe = (change: SchemaChange) => {
  switch (change.kind) {
    case 'created':
      return `Created the database schema (${change.version})`;
    case 'upgraded':
      return `Upgraded the database schema from ${change.from} to ${change.version}`;
    case 'unchanged':
      return `The database schema is up to date (${change.version})`;
    case 'adopted':
      return change.from === change.version
        ? `Adopted a database set up by prisma db push as schema ${change.from}`
        : `Adopted a database set up by prisma db push as schema ${change.from}, and upgraded it to ${change.version}`;
  }
};

async function main() {
  const dir = process.env.SCHEMA_SQL_DIR ?? join(process.cwd(), 'prisma/sql');
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    console.log(describe(await applySchema(db, readSchemaSql(dir))));
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(
      e instanceof SchemaRefused ? e.message : 'Applying the schema failed',
    );
    if (!(e instanceof SchemaRefused)) console.error(e);
    process.exit(1);
  });
}
