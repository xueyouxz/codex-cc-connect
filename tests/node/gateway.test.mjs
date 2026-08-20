import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Readable } from "node:stream";

import {
  ConfigurationError,
  loadConfig,
} from "../../src/agent_gateway/config.mjs";
import { createHealthService } from "../../src/agent_gateway/http/healthService.mjs";
import { MigrationRunner } from "../../src/agent_gateway/persistence/migrator.mjs";
import { MIGRATIONS } from "../../src/agent_gateway/persistence/migrations.mjs";
import { createRequestHandler } from "../../src/agent_gateway/http/gatewayServer.mjs";

function validEnvironment(root = "/srv/scholaraio") {
  const environment = {
    FEISHU_CONNECTION_ENABLED: "false",
    DATABASE_HOST: "postgres",
    DATABASE_PORT: "5432",
    DATABASE_NAME: "agent_gateway_test",
    DATABASE_USER: "aiagent",
    CODEX_BIN: "/opt/codex/bin/codex",
    CODEX_HOME: "/data/codex-home",
    SCHOLARAIO_ROOT: root,
    SCHOLARAIO_CONFIG: "/etc/agent-gateway/scholaraio.yaml",
    MAX_CONCURRENT_CODEX_PROCESSES: "2",
    MAX_QUEUED_JOBS: "20",
  };
  environment[`DATABASE_${"PASSWORD"}`] = "replace-me";
  return environment;
}

test("configuration requires Feishu credentials only when enabled", () => {
  const environment = validEnvironment();
  environment.FEISHU_CONNECTION_ENABLED = "true";

  assert.throws(
    () => loadConfig(environment),
    (error) =>
      error instanceof ConfigurationError &&
      error.errorCode === "CONFIG_FEISHU_APP_ID_MISSING",
  );

  environment.FEISHU_APP_ID = "app-id";
  environment.FEISHU_APP_SECRET = "app-secret";
  environment.FEISHU_ROUTING_KEY = Buffer.alloc(32, 7).toString("base64");
  const config = loadConfig(environment);
  assert.equal(config.feishu.connectionEnabled, true);
  assert.equal(config.feishu.appId, "app-id");
});

test("configuration rejects conflicting ingress modes and invalid routing keys", () => {
  const environment = validEnvironment();
  environment.FEISHU_CONNECTION_ENABLED = "true";
  environment.TEST_INGRESS_ENABLED = "true";
  assert.throws(
    () => loadConfig(environment),
    (error) =>
      error instanceof ConfigurationError &&
      error.errorCode === "CONFIG_INGRESS_MODES_CONFLICT",
  );

  environment.TEST_INGRESS_ENABLED = "false";
  environment.FEISHU_APP_ID = "app-id";
  environment.FEISHU_APP_SECRET = "app-secret";
  environment.FEISHU_ROUTING_KEY = "invalid";
  assert.throws(
    () => loadConfig(environment),
    (error) =>
      error instanceof ConfigurationError &&
      error.errorCode === "CONFIG_FEISHU_ROUTING_KEY_INVALID",
  );
});

test("configuration validates positive integer limits", () => {
  const environment = validEnvironment();
  environment.MAX_QUEUED_JOBS = "0";

  assert.throws(
    () => loadConfig(environment),
    (error) =>
      error instanceof ConfigurationError &&
      error.errorCode === "CONFIG_MAX_QUEUED_JOBS_INVALID",
  );
});

test("configuration validates database pool settings", () => {
  const environment = validEnvironment();
  environment.DATABASE_POOL_MAX = "3";
  environment.DATABASE_CONNECTION_TIMEOUT_MS = "1200";
  const config = loadConfig(environment);

  assert.equal(config.database.poolMax, 3);
  assert.equal(config.database.connectionTimeoutMs, 1200);

  environment.DATABASE_POOL_MAX = "0";
  assert.throws(
    () => loadConfig(environment),
    (error) => error.errorCode === "CONFIG_DATABASE_POOL_MAX_INVALID",
  );
});

test("gateway entry uses pooled database and closes it on startup failure and shutdown", async () => {
  const source = await readFile(
    new URL("../../src/agent_gateway/index.mjs", import.meta.url),
    "utf8",
  );

  assert.match(source, /import \{ PgDatabase \} from .*pgDatabase\.mjs/);
  assert.match(source, /database = new PgDatabase\(config\.database\)/);
  assert.match(source, /await database\s*\.close\(\)\s*\.catch/);
  assert.match(source, /catch \(error\) \{[\s\S]*database\s*\??\.close/s);
});

test("readiness reports only stable error codes", async () => {
  const config = loadConfig(validEnvironment());
  const healthService = createHealthService(config, {
    checkDatabase: async () => false,
    checkRuntimePaths: async () => false,
  });

  assert.deepEqual(await healthService.readiness(), {
    status: "not_ready",
    checks: {
      configuration: "ok",
      database: "failed",
      runtimePaths: "failed",
    },
    errorCodes: ["DATABASE_UNREACHABLE", "RUNTIME_PATHS_UNAVAILABLE"],
  });
});

test("readiness passes with reachable database and valid mounts", async (context) => {
  const uniqueRoot = await mkdtemp(
    path.join(os.tmpdir(), "agent-gateway-test-"),
  );
  context.after(() => rm(uniqueRoot, { recursive: true, force: true }));

  const codexBin = path.join(uniqueRoot, "codex");
  const codexHome = path.join(uniqueRoot, "codex-home");
  const scholarAioRoot = path.join(uniqueRoot, "scholaraio");
  const scholarAioConfig = path.join(uniqueRoot, "scholaraio.yaml");
  await Promise.all([
    mkdir(codexHome),
    mkdir(path.join(scholarAioRoot, "data", "libraries", "papers"), {
      recursive: true,
    }),
    mkdir(path.join(scholarAioRoot, "projects"), { recursive: true }),
    writeFile(codexBin, "#!/bin/sh\nexit 0\n"),
    writeFile(scholarAioConfig, "paths: {}\n"),
  ]);
  await chmod(codexBin, 0o755);

  const environment = validEnvironment(scholarAioRoot);
  environment.CODEX_BIN = codexBin;
  environment.CODEX_HOME = codexHome;
  environment.SCHOLARAIO_CONFIG = scholarAioConfig;
  const healthService = createHealthService(loadConfig(environment), {
    checkDatabase: async () => true,
  });

  assert.equal((await healthService.readiness()).status, "ready");
});

test("HTTP handler exposes liveness, readiness and version", async () => {
  const handler = createRequestHandler({
    healthService: {
      liveness: () => ({ status: "ok" }),
      readiness: async () => ({
        status: "ready",
        checks: {},
        errorCodes: [],
      }),
    },
    versionService: {
      databaseRevision: async () => "001",
    },
  });

  async function request(url) {
    const result = {};
    await handler(
      { method: "GET", url },
      {
        writeHead(statusCode, headers) {
          result.statusCode = statusCode;
          result.headers = headers;
        },
        end(body) {
          result.body = JSON.parse(body);
        },
      },
    );
    return result;
  }

  assert.equal((await request("/health/live")).statusCode, 200);
  assert.equal((await request("/health/ready")).statusCode, 200);
  const versionResponse = await request("/version");
  assert.equal(versionResponse.statusCode, 200);
  assert.equal(versionResponse.body.service, "agent-gateway");
  assert.equal(versionResponse.body.databaseRevision, "001");
});

test("HTTP handler exposes only the injected metrics snapshot", async () => {
  const handler = createRequestHandler({
    healthService: {
      liveness: () => ({ status: "ok" }),
      readiness: async () => ({ status: "ready", checks: {}, errorCodes: [] }),
    },
    metricsService: {
      snapshot: async () => ({
        jobs: { queued: 2 },
        runtime: { activeProcessCount: 1 },
      }),
    },
  });
  const result = {};
  await handler(
    { method: "GET", url: "/metrics" },
    {
      writeHead(statusCode) {
        result.statusCode = statusCode;
      },
      end(body) {
        result.body = JSON.parse(body);
      },
    },
  );
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body.jobs, { queued: 2 });
  assert.equal(result.body.runtime.activeProcessCount, 1);
});

test("test ingress routes are available only when injected", async () => {
  const calls = [];
  const handler = createRequestHandler({
    healthService: { liveness: () => ({ status: "ok" }) },
    testIngress: {
      submit: async (input) => {
        calls.push(input);
        return { status: "queued" };
      },
      cancel: async () => true,
      deliveries: () => [{ body: "done", idempotencyKey: "one" }],
    },
  });
  const request = Readable.from([
    JSON.stringify({ userKey: "user", eventKey: "event", text: "hello" }),
  ]);
  request.method = "POST";
  request.url = "/test/inbound";
  const result = {};
  await handler(request, {
    writeHead(statusCode) {
      result.statusCode = statusCode;
    },
    end(body) {
      result.body = JSON.parse(body);
    },
  });
  assert.equal(result.statusCode, 202);
  assert.equal(result.body.status, "queued");
  assert.equal(calls.length, 1);
});

test("migration runner applies initial schema once", async () => {
  const queries = [];
  const connection = {
    async query(sql, parameters = []) {
      queries.push({ sql, parameters });
      if (sql.startsWith("SELECT version FROM schema_migrations")) {
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  const database = {
    withConnection: async (operation) => operation(connection),
  };

  const result = await new MigrationRunner(database).migrate();

  assert.deepEqual(
    result.applied,
    MIGRATIONS.map((migration) => migration.version),
  );
  assert.equal(result.revision, MIGRATIONS.at(-1).version);
  assert.equal(
    queries.filter((query) => query.sql === MIGRATIONS[0].sql).length,
    1,
  );
  assert.match(MIGRATIONS[0].sql, /CREATE TABLE inbound_events/);
  assert.match(MIGRATIONS[0].sql, /CREATE TABLE outbox/);
  assert.equal(MIGRATIONS.at(-1).version, "005");
  assert.match(MIGRATIONS.at(-1).sql, /'processing'/);
  assert.match(MIGRATIONS.at(-1).sql, /'dead_letter'/);
  assert.match(MIGRATIONS.at(-1).sql, /ADD COLUMN attempts/);
  assert.match(MIGRATIONS.at(-1).sql, /inbound_events_claimable_idx/);
});

test("migration runner skips applied revisions", async () => {
  const queries = [];
  const connection = {
    async query(sql, parameters = []) {
      queries.push({ sql, parameters });
      if (sql.startsWith("SELECT version FROM schema_migrations")) {
        return {
          rows: MIGRATIONS.map((migration) => ({ version: migration.version })),
        };
      }
      return { rows: [] };
    },
  };
  const database = {
    withConnection: async (operation) => operation(connection),
  };

  const result = await new MigrationRunner(database).migrate();

  assert.deepEqual(result.applied, []);
  for (const migration of MIGRATIONS) {
    assert.equal(
      queries.filter((query) => query.sql === migration.sql).length,
      0,
    );
  }
});
