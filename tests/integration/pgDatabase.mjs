import assert from "node:assert/strict";

import { MigrationRunner } from "../../src/agent_gateway/persistence/migrator.mjs";
import {
  mapDatabaseError,
  PgDatabase,
} from "../../src/agent_gateway/persistence/pgDatabase.mjs";

const database = new PgDatabase({
  host: requiredEnvironment("DATA2_DATABASE_HOST"),
  port: Number.parseInt(requiredEnvironment("DATA2_DATABASE_PORT"), 10),
  name: requiredEnvironment("DATA2_DATABASE_NAME"),
  user: requiredEnvironment("DATA2_DATABASE_USER"),
  credential: requiredEnvironment("DATA2_DATABASE_PASSWORD"),
  poolMax: 3,
  connectionTimeoutMs: 2000,
});

const firstMigration = await new MigrationRunner(database).migrate();
assert.equal(firstMigration.revision, "005");
assert.deepEqual(firstMigration.applied, ["001", "002", "003", "004", "005"]);
const repeatedMigration = await new MigrationRunner(database).migrate();
assert.equal(repeatedMigration.revision, "005");
assert.deepEqual(repeatedMigration.applied, []);
assert.equal(await database.verifyReadWrite(), true);
assert.equal(await database.schemaRevision(), "005");

const typeResult = await database.query(
  `
SELECT $1::jsonb AS json_value,
       $2::bytea AS bytes_value,
       $3::timestamptz AS timestamp_value,
       $4::bigint AS big_value,
       $5::integer AS small_value,
       $6::boolean AS flag_value,
       $7::text AS null_value
`,
  [
    { nested: true },
    Buffer.from("gateway"),
    new Date("2026-01-01T00:00:00.000Z"),
    "9007199254740993",
    7,
    true,
    null,
  ],
);
const row = typeResult.rows[0];
assert.deepEqual(row.json_value, { nested: true });
assert.equal(Buffer.isBuffer(row.bytes_value), true);
assert.equal(row.bytes_value.toString("utf8"), "gateway");
assert.equal(row.timestamp_value.toISOString(), "2026-01-01T00:00:00.000Z");
assert.equal(row.big_value, "9007199254740993");
assert.equal(row.small_value, 7);
assert.equal(row.flag_value, true);
assert.equal(row.null_value, null);

await database.withConnection(async (connection) => {
  await connection.query("BEGIN");
  await connection.query(
    "CREATE TEMP TABLE data2_rollback (value text NOT NULL)",
  );
  await connection.query("INSERT INTO data2_rollback (value) VALUES ($1)", [
    "before rollback",
  ]);
  await connection.query("ROLLBACK");
});

await database.withConnection(async (connection) => {
  await connection.query("BEGIN");
  await connection.query("CREATE TEMP TABLE data2_unique (value text UNIQUE)");
  await connection.query("INSERT INTO data2_unique (value) VALUES ($1)", [
    "same",
  ]);
  await assert.rejects(
    () =>
      connection.query("INSERT INTO data2_unique (value) VALUES ($1)", [
        "same",
      ]),
    (error) => error.errorCode === "DATABASE_CONSTRAINT_UNIQUE",
  );
  await connection.query("ROLLBACK");
});

const mapped = mapDatabaseError(
  Object.assign(new Error("private"), { code: "40001" }),
);
assert.equal(mapped.errorCode, "DATABASE_SERIALIZATION_FAILURE");

await Promise.all([database.close(), database.close()]);
await assert.rejects(
  () => database.query("SELECT 1"),
  (error) => error.errorCode === "DATABASE_CLOSED",
);

process.stdout.write("DATA2_POSTGRES_ACCEPTANCE=PASS\n");

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name}_MISSING`);
  }
  return value;
}
