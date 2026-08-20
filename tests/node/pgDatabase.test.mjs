import assert from "node:assert/strict";
import test from "node:test";

import {
  mapDatabaseError,
  PgDatabase,
  PgDatabaseError,
} from "../../src/agent_gateway/persistence/pgDatabase.mjs";

class FakePool {
  constructor(config) {
    this.config = config;
    this.queries = [];
    this.clients = [];
    this.endCalls = 0;
    this.handlers = new Map();
  }

  on(event, handler) {
    this.handlers.set(event, handler);
  }

  async query(sql, parameters) {
    this.queries.push({ sql, parameters });
    return { rows: [{ value: "ok" }], command: "SELECT" };
  }

  async connect() {
    const client = {
      queries: [],
      released: 0,
      async query(sql, parameters) {
        this.queries.push({ sql, parameters });
        return { rows: [{ value: "ok" }], command: "SELECT" };
      },
      release() {
        this.released += 1;
      },
    };
    this.clients.push(client);
    return client;
  }

  async end() {
    this.endCalls += 1;
  }
}

function databaseFixture() {
  let pool;
  const database = new PgDatabase(
    {
      host: "postgres",
      port: 5432,
      name: "gateway",
      user: "agent",
      credential: "replace-me",
      poolMax: 3,
      connectionTimeoutMs: 1200,
    },
    {
      PoolClass: class extends FakePool {
        constructor(config) {
          super(config);
          pool = this;
        }
      },
    },
  );
  return { database, pool };
}

test("pg database builds a bounded pool configuration", async () => {
  const { database, pool } = databaseFixture();

  assert.deepEqual(pool.config, {
    host: "postgres",
    port: 5432,
    database: "gateway",
    user: "agent",
    ...{ password: "replace-me" },
    max: 3,
    connectionTimeoutMillis: 1200,
  });
  await database.close();
});

test("query forwards SQL and parameters without formatting", async () => {
  const { database, pool } = databaseFixture();
  const values = [
    { nested: true },
    Buffer.from("ok"),
    new Date("2026-01-01T00:00:00Z"),
  ];

  const result = await database.query("SELECT $1, $2, $3", values);

  assert.equal(result.command, "SELECT");
  assert.equal(pool.queries[0].sql, "SELECT $1, $2, $3");
  assert.equal(pool.queries[0].parameters, values);
  await database.close();
});

test("withConnection releases the client after a transaction callback", async () => {
  const { database, pool } = databaseFixture();
  const result = await database.withConnection(async (connection) => {
    await connection.query("BEGIN");
    await connection.query("COMMIT");
    return "done";
  });

  assert.equal(result, "done");
  assert.equal(pool.clients[0].queries.length, 2);
  assert.equal(pool.clients[0].released, 1);
  await database.close();
});

test("withConnection releases the client when the callback fails", async () => {
  const { database, pool } = databaseFixture();

  await assert.rejects(
    () =>
      database.withConnection(async () => {
        throw new PgDatabaseError("DATABASE_QUERY_FAILED");
      }),
    (error) => error.errorCode === "DATABASE_QUERY_FAILED",
  );
  assert.equal(pool.clients[0].released, 1);
  await database.close();
});

test("close is idempotent and rejects new work", async () => {
  const { database, pool } = databaseFixture();

  await Promise.all([database.close(), database.close()]);
  assert.equal(pool.endCalls, 1);
  await assert.rejects(
    () => database.query("SELECT 1"),
    (error) => error.errorCode === "DATABASE_CLOSED",
  );
});

test("read write probe uses one released client and commits", async () => {
  const { database, pool } = databaseFixture();

  assert.equal(await database.verifyReadWrite(), true);
  assert.deepEqual(
    pool.clients[0].queries.map(({ sql }) => sql),
    [
      "BEGIN",
      "CREATE TEMP TABLE gateway_write_probe (value text NOT NULL) ON COMMIT DROP",
      "INSERT INTO gateway_write_probe (value) VALUES ($1)",
      "SELECT value FROM gateway_write_probe LIMIT 1",
      "COMMIT",
    ],
  );
  assert.deepEqual(pool.clients[0].queries[2].parameters, ["ok"]);
  assert.equal(pool.clients[0].released, 1);
  await database.close();
});

test("SQLSTATE errors map to stable non-sensitive codes", () => {
  const unique = mapDatabaseError(
    Object.assign(new Error("private detail"), { code: "23505" }),
  );
  const refused = mapDatabaseError(
    Object.assign(new Error("private detail"), { code: "ECONNREFUSED" }),
  );
  const timeout = mapDatabaseError(
    Object.assign(new Error("private detail"), { code: "ETIMEDOUT" }),
  );

  assert.equal(unique.errorCode, "DATABASE_CONSTRAINT_UNIQUE");
  assert.equal(unique.sqlState, "23505");
  assert.equal(refused.errorCode, "DATABASE_CONNECTION_FAILED");
  assert.equal(timeout.errorCode, "DATABASE_CONNECTION_TIMEOUT");
  assert.doesNotMatch(unique.message, /private detail/);
});
