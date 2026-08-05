import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ConfigurationError,
  loadConfig,
} from "../../src/agent_gateway/config.mjs";
import { createHealthService } from "../../src/agent_gateway/health.mjs";
import { createRequestHandler } from "../../src/agent_gateway/server.mjs";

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

test("configuration requires Feishu to remain disabled", () => {
  const environment = validEnvironment();
  environment.FEISHU_CONNECTION_ENABLED = "true";

  assert.throws(
    () => loadConfig(environment),
    (error) =>
      error instanceof ConfigurationError &&
      error.errorCode === "CONFIG_FEISHU_CONNECTION_MUST_BE_DISABLED",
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
});
