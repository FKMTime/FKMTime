import { applySchema, SchemaRefused, SchemaSql } from 'src/db/apply-schema';

import { scratchDatabase } from './helpers/scratch-database.helper';

const V1 = '1'.repeat(64);
const V2 = '2'.repeat(64);

// In the shape `prisma migrate diff` writes: an enum, a default, a serial, a
// unique index and a foreign key, so each part of a database's shape is there
const V1_CREATE = `
CREATE TYPE "Kind" AS ENUM ('A', 'B');
CREATE TABLE "person" (
    "id" TEXT NOT NULL,
    "kind" "Kind" NOT NULL DEFAULT 'A',
    "card" TEXT,
    CONSTRAINT "person_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "person_card_key" ON "person"("card");
CREATE TABLE "attempt" (
    "id" SERIAL NOT NULL,
    "person_id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "attempt_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "attempt" ADD CONSTRAINT "attempt_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE CASCADE ON UPDATE CASCADE;
`;

// V2 adds a column and an enum value. A fresh database has them in schema
// order; one `db push` upgraded has them at the end
const V2_CREATE = V1_CREATE.replace(`('A', 'B')`, `('C', 'A', 'B')`).replace(
  `"id" TEXT NOT NULL,`,
  `"id" TEXT NOT NULL,\n    "name" TEXT,`,
);

const V1_TO_V2 = `ALTER TYPE "Kind" ADD VALUE 'C';
ALTER TABLE "person" ADD COLUMN "name" TEXT;`;

const v1: SchemaSql = {
  version: V1,
  create: V1_CREATE,
  from: () => undefined,
  shapes: () => [],
};

const v2 = (fromV1 = V1_TO_V2): SchemaSql => ({
  version: V2,
  create: V2_CREATE,
  from: (version) => (version === V1 ? fromV1 : undefined),
  shapes: () => [{ version: V1, create: V1_CREATE }],
});

describe('applying the schema at boot', () => {
  const scratch = scratchDatabase('fkmtime_apply_schema');

  const columns = async () =>
    (
      await scratch.db.query<{ column_name: string }>(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'person' ORDER BY column_name",
      )
    ).rows.map((r) => r.column_name);

  const recorded = async () => {
    const table = await scratch.db.query<{ exists: boolean }>(
      "SELECT to_regclass('fkmtime.schema_version') IS NOT NULL AS exists",
    );
    if (!table.rows[0].exists) return [];
    return (
      await scratch.db.query<{ version: string }>(
        'SELECT version FROM fkmtime.schema_version',
      )
    ).rows.map((r) => r.version);
  };

  const schemas = async () =>
    (
      await scratch.db.query<{ nspname: string }>(
        "SELECT nspname FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema' ORDER BY nspname",
      )
    ).rows.map((r) => r.nspname);

  /** What `prisma db push` of a schema leaves: its tables, no recorded version */
  const dbPush = (create: string) => scratch.db.query(create);

  it('creates the schema in an empty database and records its version', async () => {
    expect(await applySchema(scratch.db, v1)).toEqual({
      kind: 'created',
      version: V1,
    });

    expect(await columns()).toEqual(['card', 'id', 'kind']);
    expect(await recorded()).toEqual([V1]);
  });

  it('leaves a database on the same version alone', async () => {
    await applySchema(scratch.db, v1);

    expect(await applySchema(scratch.db, v1)).toEqual({
      kind: 'unchanged',
      version: V1,
    });
    expect(await recorded()).toEqual([V1]);
  });

  it('upgrades a database on an earlier version with its script', async () => {
    await applySchema(scratch.db, v1);
    await scratch.db.query(`INSERT INTO "person" ("id") VALUES ('p1')`);

    expect(await applySchema(scratch.db, v2())).toEqual({
      kind: 'upgraded',
      from: V1,
      version: V2,
    });

    expect(await columns()).toEqual(['card', 'id', 'kind', 'name']);
    expect(await recorded()).toEqual([V2]);
    // The data recorded so far stays
    expect((await scratch.db.query('SELECT id FROM "person"')).rows).toEqual([
      { id: 'p1' },
    ]);
  });

  it('leaves the database on its version when the upgrade fails', async () => {
    await applySchema(scratch.db, v1);

    await expect(
      applySchema(
        scratch.db,
        v2(
          'ALTER TABLE "person" ADD COLUMN "name" TEXT; ALTER TABLE "missing" ADD COLUMN "x" TEXT;',
        ),
      ),
    ).rejects.toThrow('"missing" does not exist');

    expect(await columns()).toEqual(['card', 'id', 'kind']);
    expect(await recorded()).toEqual([V1]);
  });

  it('refuses a version it has no script for', async () => {
    await applySchema(scratch.db, v1);
    const v3: SchemaSql = {
      ...v2(),
      version: '3'.repeat(64),
      from: () => undefined,
    };

    await expect(applySchema(scratch.db, v3)).rejects.toThrow(SchemaRefused);
    expect(await recorded()).toEqual([V1]);
  });

  describe('a database `prisma db push` set up, with no recorded version', () => {
    it('is adopted on an earlier version and upgraded, keeping its data', async () => {
      await dbPush(V1_CREATE);
      await scratch.db.query(
        `INSERT INTO "person" ("id", "kind", "card") VALUES ('p1', 'B', 'card-1')`,
      );
      await scratch.db.query(
        `INSERT INTO "attempt" ("person_id") VALUES ('p1')`,
      );

      expect(await applySchema(scratch.db, v2())).toEqual({
        kind: 'adopted',
        from: V1,
        version: V2,
      });

      expect(await columns()).toEqual(['card', 'id', 'kind', 'name']);
      expect(await recorded()).toEqual([V2]);
      expect(
        (await scratch.db.query('SELECT id, kind, card FROM "person"')).rows,
      ).toEqual([{ id: 'p1', kind: 'B', card: 'card-1' }]);
      expect(
        (await scratch.db.query('SELECT id, person_id FROM "attempt"')).rows,
      ).toEqual([{ id: 1, person_id: 'p1' }]);
      // The shapes it compared against were built and rolled back
      expect(await schemas()).toEqual(['fkmtime', 'public']);
    });

    it('is adopted on the current version without an upgrade', async () => {
      await dbPush(V2_CREATE);

      expect(
        await applySchema(scratch.db, v2('SELECT "this is not run"')),
      ).toEqual({ kind: 'adopted', from: V2, version: V2 });
      expect(await recorded()).toEqual([V2]);
    });

    it('is adopted when `db push` upgraded it, with columns and enum values in another order', async () => {
      await dbPush(V1_CREATE);
      await dbPush(V1_TO_V2);

      expect(await applySchema(scratch.db, v2())).toEqual({
        kind: 'adopted',
        from: V2,
        version: V2,
      });
    });

    it('is left as it is when its upgrade fails', async () => {
      await dbPush(V1_CREATE);

      await expect(
        applySchema(
          scratch.db,
          v2('ALTER TABLE "missing" ADD COLUMN "x" TEXT;'),
        ),
      ).rejects.toThrow('"missing" does not exist');

      expect(await columns()).toEqual(['card', 'id', 'kind']);
      expect(await recorded()).toEqual([]);
    });

    it.each([
      [
        'an extra column',
        `${V2_CREATE}\nALTER TABLE "person" ADD COLUMN "nickname" TEXT;`,
        'unexpected: column person.nickname text',
      ],
      [
        'a missing column',
        V2_CREATE.replace(`"card" TEXT,`, '').replace(
          `CREATE UNIQUE INDEX "person_card_key" ON "person"("card");`,
          '',
        ),
        'missing: column person.card text',
      ],
      [
        'another type',
        V2_CREATE.replace(`"card" TEXT,`, `"card" INTEGER,`),
        'missing: column person.card text',
      ],
      [
        'another foreign key action',
        V2_CREATE.replace('ON DELETE CASCADE', 'ON DELETE SET NULL'),
        'missing: constraint attempt attempt_person_id_fkey FOREIGN KEY (person_id) REFERENCES person(id) ON UPDATE CASCADE ON DELETE CASCADE',
      ],
      [
        'a missing enum value',
        V2_CREATE.replace(`('C', 'A', 'B')`, `('A', 'B')`),
        // Closest to V1, which lacks V2's column
        'unexpected: column person.name text',
      ],
      [
        'an extra index',
        `${V2_CREATE}\nCREATE INDEX "person_name_idx" ON "person"("name");`,
        'unexpected: index person person_name_idx USING btree (name)',
      ],
    ])(
      'is refused when it has %s, and left as it is',
      async (_, create, difference) => {
        await dbPush(create);
        const before = await columns();

        const refused = applySchema(scratch.db, v2());
        await expect(refused).rejects.toThrow(SchemaRefused);
        await expect(refused).rejects.toThrow(difference);
        await expect(refused).rejects.toThrow(
          'Start this competition on a fresh database',
        );

        expect(await columns()).toEqual(before);
        expect(await recorded()).toEqual([]);
      },
    );
  });
});
